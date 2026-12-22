import * as assert from 'assert';
import * as vscode from 'vscode';
import { DecorationController } from '../../decorationController';
import type { Logger } from '../../log';
import { PinManager, type Pin } from '../../pinManager';
import type { RenderScheduler } from '../../renderScheduler';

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

class FakeScheduler {
  readonly pending = new Map<string, () => void>();

  scheduleDecoration(uri: string, render: () => void): void {
    this.pending.set(uri, render);
  }

  run(uri: string): void {
    const render = this.pending.get(uri);
    this.pending.delete(uri);
    assert.ok(render, `a render was scheduled for ${uri}`);
    render();
  }
}

function extensionUri(): vscode.Uri {
  const extension = vscode.extensions.all.find((e) => e.packageJSON?.name === 'pin-point-snippets');
  assert.ok(extension, 'PinPoint extension is installed in the test host');
  return vscode.Uri.file(extension.extensionPath);
}

function makePin(uri: string): Pin {
  return {
    id: 'p1',
    uri,
    relativePath: 'fixture.txt',
    line: 1,
    column: 0,
    textPreview: 'second line',
    status: 'active',
    createdAt: 0,
    updatedAt: 0,
  };
}

suite('decoration controller (UI-03, UI-04)', () => {
  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('schedules and renders active then orphaned pins from the registry', async () => {
    const document = await vscode.workspace.openTextDocument({
      content: 'first line\nsecond line\nthird line',
      language: 'plaintext',
    });
    await vscode.window.showTextDocument(document, { preview: false });
    const uri = document.uri.toString();
    const pin = makePin(uri);
    const storage = new MemoryMemento({
      'pinpoint.state': {
        version: '1.0.0',
        folders: {
          [uri]: { activeBranch: 'default', pins: { default: [pin] } },
        },
      },
    });
    const folder = { uri: document.uri, name: 'fixture', index: 0 } as vscode.WorkspaceFolder;
    const errors: unknown[] = [];
    const logger: Logger = {
      info() {},
      warn() {},
      error: (_message, error) => errors.push(error),
    };
    const pinManager = new PinManager({ storage, folders: [folder], logger, clock: () => 0 });
    const scheduler = new FakeScheduler();
    const controller = new DecorationController({
      context: { extensionUri: extensionUri() } as vscode.ExtensionContext,
      pinManager,
      config: {
        showCodeLens: true,
        decorationStyle: 'full',
        debounceMs: 0,
        searchRadiusLines: 25,
      },
      scheduler: scheduler as unknown as RenderScheduler,
      logger,
    });

    try {
      assert.ok(scheduler.pending.has(uri), 'constructor schedules the visible document');
      scheduler.run(uri);
      assert.deepStrictEqual(errors, [], 'active pin renders without a caught error');

      pinManager.applyUpdates(uri, [
        { pinId: pin.id, line: 1, covered: true, contained: true, status: 'orphaned' },
      ]);
      assert.strictEqual(pinManager.pinsForDocument(uri)[0]?.status, 'orphaned');
      assert.ok(scheduler.pending.has(uri), 'a status change schedules a new render');
      scheduler.run(uri);
      assert.deepStrictEqual(errors, [], 'orphaned pin renders without a caught error');
    } finally {
      controller.dispose();
      pinManager.dispose();
    }
  });

  test('renders 200 pins in one editor within a generous CI ceiling', async () => {
    const lines = Array.from({ length: 250 }, (_, index) => `line ${index}`);
    const document = await vscode.workspace.openTextDocument({
      content: lines.join('\n'),
      language: 'plaintext',
    });
    await vscode.window.showTextDocument(document, { preview: false });
    const uri = document.uri.toString();
    const pins: Pin[] = Array.from({ length: 200 }, (_, index) => ({
      ...makePin(uri),
      id: `p${index}`,
      line: index,
      textPreview: lines[index],
    }));
    const storage = new MemoryMemento({
      'pinpoint.state': {
        version: '1.0.0',
        folders: {
          [uri]: { activeBranch: 'default', pins: { default: pins } },
        },
      },
    });
    const folder = { uri: document.uri, name: 'fixture', index: 0 } as vscode.WorkspaceFolder;
    const errors: unknown[] = [];
    const logger: Logger = {
      info() {},
      warn() {},
      error: (_message, error) => errors.push(error),
    };
    const pinManager = new PinManager({ storage, folders: [folder], logger, clock: () => 0 });
    const scheduler = new FakeScheduler();
    const controller = new DecorationController({
      context: { extensionUri: extensionUri() } as vscode.ExtensionContext,
      pinManager,
      config: {
        showCodeLens: true,
        decorationStyle: 'full',
        debounceMs: 0,
        searchRadiusLines: 25,
      },
      scheduler: scheduler as unknown as RenderScheduler,
      logger,
    });

    try {
      assert.ok(scheduler.pending.has(uri), 'constructor schedules the visible document');
      const started = performance.now();
      scheduler.run(uri);
      const elapsed = performance.now() - started;
      assert.deepStrictEqual(errors, []);
      assert.ok(
        elapsed < 500,
        `200 pins rendered in ${elapsed.toFixed(1)} ms; the generous CI ceiling is 500 ms`,
      );
    } finally {
      controller.dispose();
      pinManager.dispose();
    }
  });

  test('refresh is a no-op for a document no editor shows', () => {
    const errors: unknown[] = [];
    const logger: Logger = {
      info() {},
      warn() {},
      error: (_message, error) => errors.push(error),
    };
    const pinManager = new PinManager({
      storage: new MemoryMemento(),
      folders: [],
      logger,
      clock: () => 0,
    });
    const scheduler = new FakeScheduler();
    const controller = new DecorationController({
      context: { extensionUri: extensionUri() } as vscode.ExtensionContext,
      pinManager,
      config: {
        showCodeLens: true,
        decorationStyle: 'full',
        debounceMs: 0,
        searchRadiusLines: 25,
      },
      scheduler: scheduler as unknown as RenderScheduler,
      logger,
    });
    try {
      controller.refresh('file:///nowhere/missing.ts');
      assert.ok(!scheduler.pending.has('file:///nowhere/missing.ts'));
    } finally {
      controller.dispose();
      pinManager.dispose();
    }
  });
});
