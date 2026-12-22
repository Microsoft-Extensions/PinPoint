import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { jumpTo, validateNote } from '../../commands';
import type { Logger } from '../../log';
import { PinManager, type Pin } from '../../pinManager';
import {
  comparePaths,
  PinTreeDataProvider,
  pinTooltip,
  truncate,
  type PinNode,
} from '../../pinTreeDataProvider';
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
  private pending: (() => void) | undefined;

  scheduleTree(refresh: () => void): void {
    if (!this.pending) {
      this.pending = refresh;
    }
  }

  run(): void {
    const callback = this.pending;
    this.pending = undefined;
    callback?.();
  }
}

class FakeView {
  badge: vscode.ViewBadge | undefined;
  description: string | undefined;

  asTreeView(): vscode.TreeView<PinNode> {
    return this as unknown as vscode.TreeView<PinNode>;
  }
}

const logger: Logger = { info() {}, warn() {}, error() {} };

function folder(name: string, index: number): vscode.WorkspaceFolder {
  return { uri: vscode.Uri.file(`/ws/${name}`), name, index };
}

function fileIn(workspace: vscode.WorkspaceFolder, relative: string): string {
  return vscode.Uri.joinPath(workspace.uri, relative).toString();
}

function extensionUri(): vscode.Uri {
  const extension = vscode.extensions.all.find((e) => e.packageJSON?.name === 'pin-point-snippets');
  assert.ok(extension, 'PinPoint extension is installed in the test host');
  return vscode.Uri.file(extension.extensionPath);
}

interface Harness {
  manager: PinManager;
  provider: PinTreeDataProvider;
  scheduler: FakeScheduler;
  view: FakeView;
  events: (PinNode | undefined)[];
}

function make(folders: readonly vscode.WorkspaceFolder[]): Harness {
  let id = 0;
  const manager = new PinManager({
    storage: new MemoryMemento(),
    folders,
    logger,
    clock: () => 0,
    idFactory: () => `pin-${id++}`,
  });
  const scheduler = new FakeScheduler();
  const provider = new PinTreeDataProvider({
    pinManager: manager,
    folders,
    extensionUri: extensionUri(),
    scheduler: scheduler as unknown as RenderScheduler,
    logger,
  });
  const view = new FakeView();
  provider.attachView(view.asTreeView());
  const events: (PinNode | undefined)[] = [];
  provider.onDidChangeTreeData((node) => events.push(node));
  return { manager, provider, scheduler, view, events };
}

function children(provider: PinTreeDataProvider, element?: PinNode): PinNode[] {
  return provider.getChildren(element);
}

suite('tree view (TV-01 … TV-10)', () => {
  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('TV-01: multi-root shows each folder with its own branch and pins', () => {
    const app = folder('app', 0);
    const web = folder('web', 1);
    const { manager, provider } = make([app, web]);
    try {
      manager.createPin(fileIn(app, 'src/a.ts'), 1, 'app pin');
      manager.setActiveBranch(web.uri.toString(), 'feature/web');
      manager.createPin(fileIn(web, 'src/b.ts'), 2, 'web pin');

      const roots = children(provider);
      assert.deepStrictEqual(
        roots.map((node) => (node.kind === 'folder' ? node.name : node.kind)),
        ['app', 'web'],
      );

      const appNode = roots[0];
      const webNode = roots[1];
      assert.ok(appNode.kind === 'folder' && webNode.kind === 'folder');
      assert.strictEqual(provider.getTreeItem(appNode).description, 'default');
      assert.strictEqual(provider.getTreeItem(webNode).description, 'feature/web');

      const appFiles = children(provider, appNode);
      const webFiles = children(provider, webNode);
      assert.strictEqual(appFiles.length, 1);
      assert.strictEqual(webFiles.length, 1);
      assert.strictEqual(children(provider, appFiles[0]).length, 1);
      assert.strictEqual(children(provider, webFiles[0]).length, 1);
      assert.strictEqual(manager.pinsForDocument(fileIn(app, 'src/a.ts'))[0].textPreview, 'app pin');
    } finally {
      manager.dispose();
      provider.dispose();
    }
  });

  test('TV-02: a single-folder workspace hides the folder level', () => {
    const app = folder('app', 0);
    const { manager, provider } = make([app]);
    try {
      manager.createPin(fileIn(app, 'src/file10.ts'), 0, 'ten');
      manager.createPin(fileIn(app, 'src/file2.ts'), 0, 'two');
      const roots = children(provider);
      assert.ok(roots.every((node) => node.kind === 'file'), 'files are at the root');
      assert.deepStrictEqual(
        roots.map((node) => provider.getTreeItem(node).label),
        ['src/file2.ts', 'src/file10.ts'],
        'numeric collation sorts file2 before file10',
      );
    } finally {
      manager.dispose();
      provider.dispose();
    }
  });

  test('TV-03: a missing file keeps its row, warning icon and pins', () => {
    const app = folder('app', 0);
    const { manager, provider } = make([app]);
    const uri = fileIn(app, 'src/gone.ts');
    try {
      const created = manager.createPin(uri, 4, 'gone line');
      assert.ok(created.ok);
      manager.applyUpdates(uri, [
        { pinId: created.value.id, line: 4, covered: false, contained: false, status: 'missing-file' },
      ]);
      const fileNode = children(provider)[0];
      assert.ok(fileNode.kind === 'file');
      const item = provider.getTreeItem(fileNode);
      assert.strictEqual(item.description, 'missing');
      assert.ok(item.iconPath instanceof vscode.ThemeIcon);
      assert.strictEqual(item.iconPath.id, 'warning');
      assert.strictEqual(item.contextValue, 'pinpoint.file.missing');
      const pins = children(provider, fileNode);
      assert.strictEqual(pins.length, 1, 'the record is never silently dropped');
      assert.strictEqual(provider.getTreeItem(pins[0]).contextValue, 'pinpoint.pin.missing-file');
    } finally {
      manager.dispose();
      provider.dispose();
    }
  });

  test('TV-04: an orphaned line is listed with the cut-pin artwork and wording', () => {
    const app = folder('app', 0);
    const { manager, provider } = make([app]);
    const uri = fileIn(app, 'src/a.ts');
    try {
      const created = manager.createPin(uri, 7, 'orphan me');
      assert.ok(created.ok);
      manager.applyUpdates(uri, [
        { pinId: created.value.id, line: 7, covered: true, contained: true, status: 'orphaned' },
      ]);
      const fileNode = children(provider)[0];
      const pinNode = children(provider, fileNode)[0];
      const item = provider.getTreeItem(pinNode);
      assert.strictEqual(item.label, 'Line 8', 'line numbers are 1-indexed in the UI');
      assert.strictEqual(item.description, 'orphan me');
      assert.strictEqual(item.contextValue, 'pinpoint.pin.orphaned');
      const icon = item.iconPath as { light: vscode.Uri; dark: vscode.Uri };
      assert.ok(icon.dark.path.endsWith('pin-orphaned.svg'));
      assert.ok(icon.light.path.endsWith('pin-orphaned-light.svg'));
      assert.ok(item.tooltip instanceof vscode.MarkdownString);
      const rendered = item.tooltip.value.replace(/&nbsp;/g, ' ');
      assert.ok(rendered.includes('orphaned — the line was removed'), rendered);
    } finally {
      manager.dispose();
      provider.dispose();
    }
  });

  test('TV-10: a row for a pin removed before the refresh offers no inline actions', () => {
    const app = folder('app', 0);
    const { manager, provider } = make([app]);
    const uri = fileIn(app, 'src/a.ts');
    try {
      const created = manager.createPin(uri, 2, 'gone soon');
      assert.ok(created.ok);
      const pinNode = children(provider, children(provider)[0])[0];
      manager.removePin(created.value.id);
      const contextValue = provider.getTreeItem(pinNode).contextValue ?? '';
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const manifest = require('../../../package.json') as {
        contributes: { menus: { 'view/item/context': { when: string }[] } };
      };
      for (const entry of manifest.contributes.menus['view/item/context']) {
        const match = /viewItem =~ \/(.+)\/$/.exec(entry.when);
        assert.ok(match, entry.when);
        assert.ok(!new RegExp(match[1]).test(contextValue), `${entry.when} matches ${contextValue}`);
      }
    } finally {
      manager.dispose();
      provider.dispose();
    }
  });

  test('TV-05: typing coalesces into one tree refresh per 200 ms lane and keeps node identity', () => {
    const app = folder('app', 0);
    const { manager, provider, scheduler, events } = make([app]);
    const uri = fileIn(app, 'src/a.ts');
    try {
      const created = manager.createPin(uri, 0, 'line 0');
      assert.ok(created.ok);
      scheduler.run();
      const fileNode = children(provider)[0];
      events.length = 0;

      for (let line = 1; line <= 40; line++) {
        manager.applyUpdates(uri, [
          { pinId: created.value.id, line, covered: false, contained: false, textPreview: `line ${line}` },
        ]);
      }
      assert.strictEqual(events.length, 0, 'nothing fires before the tree lane runs');
      scheduler.run();
      assert.strictEqual(events.length, 1, 'forty edits produce one refresh');
      assert.strictEqual(events[0], fileNode, 'the cached file node is refreshed by identity');
      assert.strictEqual(
        provider.getTreeItem(children(provider, fileNode)[0]).label,
        'Line 41',
        'the refreshed row shows the new line number',
      );
    } finally {
      manager.dispose();
      provider.dispose();
    }
  });

  test('TV-06: a pin click reveals the file without a preview tab', async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'pinpoint-tv-'));
    const file = path.join(dir, 'pinned.txt');
    const lines = Array.from({ length: 60 }, (_, index) => `line ${index}`);
    await fs.promises.writeFile(file, lines.join('\n'));
    const workspace: vscode.WorkspaceFolder = { uri: vscode.Uri.file(dir), name: 'temp', index: 0 };
    const manager = new PinManager({
      storage: new MemoryMemento(),
      folders: [workspace],
      logger,
      clock: () => 0,
      idFactory: () => 'temp-pin',
    });
    try {
      const uri = vscode.Uri.file(file).toString();
      const created = manager.createPin(uri, 42, lines[42]);
      assert.ok(created.ok);
      await jumpTo({ pinManager: manager, logger }, created.value.id);
      const editor = vscode.window.activeTextEditor;
      assert.ok(editor, 'the file opened');
      assert.strictEqual(editor.document.uri.toString(), uri);
      assert.strictEqual(editor.selection.active.line, 42, 'the pin line is selected');
      assert.strictEqual(
        vscode.window.tabGroups.activeTabGroup.activeTab?.isPreview,
        false,
        'preview: false keeps the tab',
      );
    } finally {
      manager.dispose();
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      try {
        await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch {
        // Windows can hold the file handle briefly after the editor closes; the temp dir is disposable.
      }
    }
  });

  test('TV-07: the view badge hides at zero and shows the active count', () => {
    const app = folder('app', 0);
    const { manager, provider, scheduler, view } = make([app]);
    const uri = fileIn(app, 'src/a.ts');
    try {
      assert.strictEqual(view.badge, undefined, 'no badge when the profile is empty');
      assert.strictEqual(view.description, 'default');

      const created = manager.createPin(uri, 0, 'pinned');
      assert.ok(created.ok);
      scheduler.run();
      const shown = view.badge as vscode.ViewBadge | undefined;
      assert.strictEqual(shown?.value, 1);
      assert.strictEqual(shown?.tooltip, '1 pin on default');

      manager.removePin(created.value.id);
      scheduler.run();
      assert.strictEqual(view.badge, undefined, 'a zero badge is hidden, not shown as 0');
    } finally {
      manager.dispose();
      provider.dispose();
    }
  });

  test('TV-08: a branch switch repaints the tree while item identities stay stable', () => {
    const app = folder('app', 0);
    const { manager, provider, scheduler } = make([app]);
    const uri = fileIn(app, 'src/a.ts');
    try {
      manager.createPin(uri, 1, 'on default');
      scheduler.run();
      const defaultFile = children(provider)[0];
      const defaultId = provider.getTreeItem(defaultFile).id;

      manager.setActiveBranch(app.uri.toString(), 'feature');
      scheduler.run();
      assert.deepStrictEqual(children(provider), [], 'the feature branch starts with no pins');

      manager.createPin(uri, 9, 'on feature');
      scheduler.run();
      const featureFile = children(provider)[0];
      assert.strictEqual(provider.getTreeItem(featureFile).id, defaultId, 'same id keeps expansion');

      manager.setActiveBranch(app.uri.toString(), 'default');
      scheduler.run();
      const back = children(provider)[0];
      assert.strictEqual(provider.getTreeItem(back).id, defaultId);
      assert.strictEqual(provider.getTreeItem(children(provider, back)[0]).label, 'Line 2');
    } finally {
      manager.dispose();
      provider.dispose();
    }
  });

  test('TV-09: a note containing a command link is rendered as escaped text', () => {
    const pin: Pin = {
      id: 'p1',
      uri: 'file:///ws/src/a.ts',
      relativePath: 'src/a.ts',
      line: 42,
      column: 0,
      textPreview: 'const x = 1;',
      status: 'active',
      note: '[x](command:evil.run) and **not bold**',
      branch: featureBranch(),
      createdAt: 0,
      updatedAt: 0,
    };
    const tooltip = pinTooltip(pin);
    assert.strictEqual(tooltip.isTrusted, false);
    assert.ok(!tooltip.value.includes('](command:'), tooltip.value);
    assert.ok(tooltip.value.includes('\\[x\\]'), tooltip.value);
    assert.ok(!tooltip.value.includes('**not bold**'), 'markdown in a note is literal text');
  });
});

function featureBranch(): string {
  return 'feature/auth';
}

suite('tree helpers', () => {
  test('numeric collation orders file2 before file10', () => {
    const values = ['file10.ts', 'file2.ts', 'file1.ts'];
    assert.deepStrictEqual(values.sort(comparePaths), ['file1.ts', 'file2.ts', 'file10.ts']);
  });

  test('descriptions truncate at 60 characters', () => {
    const long = 'x'.repeat(80);
    assert.strictEqual(truncate(long).length, 60);
    assert.ok(truncate(long).endsWith('…'));
    assert.strictEqual(truncate('short'), 'short');
  });

  test('note validation rejects more than 2000 characters', () => {
    assert.strictEqual(validateNote('x'.repeat(2000)), undefined);
    assert.ok(validateNote('x'.repeat(2001)));
  });
});
