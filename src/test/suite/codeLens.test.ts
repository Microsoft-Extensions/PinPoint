import * as assert from 'assert';
import * as vscode from 'vscode';
import type { Config } from '../../config';
import type { Logger } from '../../log';
import { PinCodeLensProvider, PIN_LENS_TITLE, UNPIN_LENS_TITLE } from '../../pinCodeLensProvider';
import { PinManager, type Pin } from '../../pinManager';

class MemoryMemento implements vscode.Memento {
  constructor(private readonly data: Record<string, unknown> = {}) {}

  keys(): readonly string[] {
    return Object.keys(this.data);
  }

  get<T>(key: string, defaultValue?: T): T | undefined {
    return (this.data[key] as T | undefined) ?? defaultValue;
  }

  update(key: string, value: unknown): Thenable<void> {
    this.data[key] = value;
    return Promise.resolve();
  }
}

const logger: Logger = {
  info() {},
  warn() {},
  error() {},
};

function config(overrides: Partial<Config> = {}): Config {
  return {
    showCodeLens: true,
    decorationStyle: 'full',
    debounceMs: 0,
    searchRadiusLines: 25,
    ...overrides,
  };
}

function makePin(uri: string, line: number): Pin {
  return {
    id: `p${line}`,
    uri,
    relativePath: 'fixture.txt',
    line,
    column: 0,
    textPreview: `line ${line}`,
    status: 'active',
    createdAt: 0,
    updatedAt: 0,
  };
}

function makePinManager(document: vscode.TextDocument, pins: readonly Pin[]): PinManager {
  const uri = document.uri.toString();
  const storage = new MemoryMemento({
    'pinpoint.state': {
      version: '1.0.0',
      folders: {
        [uri]: { activeBranch: 'default', pins: { default: pins } },
      },
    },
  });
  const folder = { uri: document.uri, name: 'fixture', index: 0 } as vscode.WorkspaceFolder;
  return new PinManager({ storage, folders: [folder], logger, clock: () => 0 });
}

async function openFixture(lines: readonly string[]): Promise<vscode.TextDocument> {
  const document = await vscode.workspace.openTextDocument({
    content: lines.join('\n'),
    language: 'plaintext',
  });
  await vscode.window.showTextDocument(document, { preview: false });
  return document;
}

suite('CodeLens provider (UI-01, UI-02, UI-06)', () => {
  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('one lens follows the active line and toggles its title', async () => {
    const document = await openFixture(['first', 'second', 'third']);
    const uri = document.uri.toString();
    const pinManager = makePinManager(document, [makePin(uri, 1)]);
    const provider = new PinCodeLensProvider({ pinManager, config: config() });
    let fires = 0;
    const subscription = provider.onDidChangeCodeLenses(() => {
      fires += 1;
    });
    const editor = vscode.window.activeTextEditor;
    assert.ok(editor, 'the fixture document is the active editor');

    try {
      editor.selection = new vscode.Selection(0, 0, 0, 0);
      provider.refresh(true);

      let lenses = provider.provideCodeLenses(document);
      assert.strictEqual(lenses.length, 1, 'exactly one lens');
      assert.strictEqual(lenses[0].range.start.line, 0);
      assert.strictEqual(lenses[0].range.end.line, 0);
      assert.strictEqual(lenses[0].command?.title, PIN_LENS_TITLE);
      assert.deepStrictEqual(lenses[0].command?.arguments, [uri, 0]);

      const firesBeforeMove = fires;
      editor.selection = new vscode.Selection(1, 0, 1, 0);
      provider.refresh();

      assert.ok(fires > firesBeforeMove, 'moving to another line invalidates the lens');
      lenses = provider.provideCodeLenses(document);
      assert.strictEqual(lenses.length, 1, 'the old line does not keep a lens');
      assert.strictEqual(lenses[0].range.start.line, 1);
      assert.strictEqual(lenses[0].command?.title, UNPIN_LENS_TITLE);
      assert.deepStrictEqual(lenses[0].command?.arguments, [uri, 1]);
    } finally {
      subscription.dispose();
      provider.dispose();
      pinManager.dispose();
    }
  });

  test('horizontal movement within a line does not refresh the lens (UI-02)', async () => {
    const document = await openFixture(['first', 'second', 'third']);
    const pinManager = makePinManager(document, []);
    const provider = new PinCodeLensProvider({ pinManager, config: config() });
    let fires = 0;
    const subscription = provider.onDidChangeCodeLenses(() => {
      fires += 1;
    });
    const editor = vscode.window.activeTextEditor;
    assert.ok(editor, 'the fixture document is the active editor');

    try {
      editor.selection = new vscode.Selection(1, 0, 1, 0);
      provider.refresh(true);
      const firesAfterLineChange = fires;

      editor.selection = new vscode.Selection(1, 2, 1, 2);
      provider.refresh();
      assert.strictEqual(fires, firesAfterLineChange, 'same-line movement is a no-op');

      editor.selection = new vscode.Selection(2, 0, 2, 0);
      provider.refresh();
      assert.ok(fires > firesAfterLineChange, 'a new line invalidates the lens');
      assert.strictEqual(provider.provideCodeLenses(document)[0]?.range.start.line, 2);
    } finally {
      subscription.dispose();
      provider.dispose();
      pinManager.dispose();
    }
  });

  test('showCodeLens false returns no lenses (UI-06)', async () => {
    const document = await openFixture(['first', 'second']);
    const pinManager = makePinManager(document, []);
    const settings = config();
    const provider = new PinCodeLensProvider({ pinManager, config: settings });
    const editor = vscode.window.activeTextEditor;
    assert.ok(editor, 'the fixture document is the active editor');

    try {
      editor.selection = new vscode.Selection(0, 0, 0, 0);
      provider.refresh(true);
      assert.strictEqual(provider.provideCodeLenses(document).length, 1);

      settings.showCodeLens = false;
      provider.refresh(true);
      assert.deepStrictEqual(provider.provideCodeLenses(document), []);
    } finally {
      provider.dispose();
      pinManager.dispose();
    }
  });
});
