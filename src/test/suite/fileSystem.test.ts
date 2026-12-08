import * as assert from 'assert';
import * as vscode from 'vscode';
import { PinManager } from '../../pinManager';
import type { Logger } from '../../log';
import { FileSystemWatch } from '../../fileSystemWatch';

const logger: Logger = { info() {}, warn() {}, error() {} };
const root = vscode.Uri.file('/ws/app');
const folder: vscode.WorkspaceFolder = { uri: root, name: 'app', index: 0 };

function file(relative: string): string {
  return vscode.Uri.joinPath(root, relative).toString();
}

function make(): PinManager {
  let id = 0;
  return new PinManager({
    storage: {} as vscode.Memento,
    folders: [folder],
    logger,
    clock: () => 1000,
    idFactory: () => `id-${id++}`,
  });
}

suite('PinManager rename and delete (FS-01, FS-02)', () => {
  test('FS-01: a file rename rewrites uri and relativePath, keeping the line', () => {
    const manager = make();
    try {
      manager.createPin(file('src/a.ts'), 4, 'const a = 1;');
      manager.applyRenames([{ from: file('src/a.ts'), to: file('src/b.ts') }]);
      const pins = manager.pinsForDocument(file('src/b.ts'));
      assert.strictEqual(pins.length, 1);
      assert.strictEqual(pins[0].uri, file('src/b.ts'));
      assert.ok(pins[0].relativePath.replace(/\\/g, '/').endsWith('src/b.ts'));
      assert.strictEqual(pins[0].line, 4);
      assert.strictEqual(pins[0].status, 'active');
      assert.strictEqual(manager.pinsForDocument(file('src/a.ts')).length, 0);
    } finally {
      manager.dispose();
    }
  });

  test('FS-01: a directory rename rewrites every pin beneath it', () => {
    const manager = make();
    try {
      manager.createPin(file('src/a.ts'), 1, 'a');
      manager.createPin(file('src/deep/b.ts'), 2, 'b');
      manager.applyRenames([{ from: file('src'), to: file('lib') }]);
      assert.strictEqual(manager.pinsForDocument(file('lib/a.ts')).length, 1);
      assert.strictEqual(manager.pinsForDocument(file('lib/deep/b.ts')).length, 1);
      assert.strictEqual(manager.pinsForDocument(file('src/a.ts')).length, 0);
    } finally {
      manager.dispose();
    }
  });

  test('FS-01: every branch bucket of every folder is rewritten', () => {
    const manager = make();
    try {
      const uri = file('src/a.ts');
      manager.createPin(uri, 1, 'on default');
      manager.setActiveBranch(root.toString(), 'feature');
      manager.createPin(uri, 2, 'on feature');
      manager.applyRenames([{ from: uri, to: file('src/moved.ts') }]);
      const moved = file('src/moved.ts');
      assert.strictEqual(manager.pinsForDocument(moved).length, 1);
      manager.setActiveBranch(root.toString(), 'default');
      assert.strictEqual(manager.pinsForDocument(moved).length, 1);
    } finally {
      manager.dispose();
    }
  });

  test('FS-01: a case-only rename is applied verbatim', () => {
    const manager = make();
    try {
      manager.createPin(file('README.md'), 0, 'title');
      manager.applyRenames([{ from: file('README.md'), to: file('readme.md') }]);
      assert.strictEqual(manager.pinsForDocument(file('readme.md')).length, 1);
    } finally {
      manager.dispose();
    }
  });

  test('FS-01: renaming the workspace folder re-keys the bucket and keeps pins reachable', () => {
    const manager = make();
    try {
      manager.createPin(file('src/a.ts'), 2, 'x');
      const oldRoot = root.toString();
      const newRoot = vscode.Uri.file('/ws/renamed').toString();
      manager.applyRenames([{ from: oldRoot, to: newRoot }]);
      const moved = vscode.Uri.joinPath(vscode.Uri.file('/ws/renamed'), 'src/a.ts').toString();
      assert.strictEqual(manager.pinsForFolder(newRoot).length, 1);
      assert.strictEqual(manager.pinsForDocument(moved).length, 1);
    } finally {
      manager.dispose();
    }
  });

  test('P4-07: setFolders retains a removed folder and restores it on re-add', () => {
    const manager = make();
    try {
      manager.createPin(file('src/a.ts'), 2, 'x');
      const empty: vscode.WorkspaceFolder[] = [];
      manager.setFolders(empty);
      assert.strictEqual(manager.pinsForFolder(root.toString()).length, 0);
      manager.setFolders([folder]);
      assert.strictEqual(manager.pinsForFolder(root.toString()).length, 1);
    } finally {
      manager.dispose();
    }
  });

  test('P4-07: removing a folder notifies listeners so views and context keys re-sync', () => {
    const manager = make();
    try {
      manager.createPin(file('src/a.ts'), 2, 'x');
      const seen: string[] = [];
      manager.onDidChangePins((e) => seen.push(`${e.reason}:${e.folderUri}`));
      manager.setFolders([]);
      assert.deepStrictEqual(seen, [`bulk:${root.toString()}`]);
    } finally {
      manager.dispose();
    }
  });

  test('FS-01: a rename onto a file with pins does not leave duplicate active lines', () => {
    const manager = make();
    try {
      manager.createPin(file('src/a.ts'), 4, 'one');
      manager.createPin(file('src/b.ts'), 4, 'two');
      manager.applyRenames([{ from: file('src/a.ts'), to: file('src/b.ts') }]);
      const pins = manager.pinsForDocument(file('src/b.ts'));
      const activeOnFour = pins.filter((pin) => pin.line === 4 && pin.status === 'active');
      assert.strictEqual(activeOnFour.length, 1, 'one icon per line survives a merging rename');
      assert.strictEqual(pins.length, 2, 'neither record is dropped');
    } finally {
      manager.dispose();
    }
  });

  test('FS-02: deleting a file marks its pins missing-file and keeps the record and line', () => {
    const manager = make();
    try {
      manager.createPin(file('src/gone.ts'), 7, 'gone line');
      manager.markMissing([file('src/gone.ts')]);
      const pins = manager.pinsForDocument(file('src/gone.ts'));
      assert.strictEqual(pins.length, 1);
      assert.strictEqual(pins[0].status, 'missing-file');
      assert.strictEqual(pins[0].line, 7);
    } finally {
      manager.dispose();
    }
  });

  test('FS-02: deleting a directory marks every pin beneath it', () => {
    const manager = make();
    try {
      manager.createPin(file('src/a.ts'), 1, 'a');
      manager.createPin(file('src/deep/b.ts'), 2, 'b');
      manager.createPin(file('other/c.ts'), 3, 'c');
      manager.markMissing([file('src')]);
      assert.strictEqual(manager.pinsForDocument(file('src/a.ts'))[0].status, 'missing-file');
      assert.strictEqual(manager.pinsForDocument(file('src/deep/b.ts'))[0].status, 'missing-file');
      assert.strictEqual(manager.pinsForDocument(file('other/c.ts'))[0].status, 'active');
    } finally {
      manager.dispose();
    }
  });

  test('FS-02: a restored file returns missing-file pins to orphaned for reconciliation', () => {
    const manager = make();
    try {
      manager.createPin(file('src/a.ts'), 3, 'x');
      manager.markMissing([file('src/a.ts')]);
      manager.clearMissing([file('src/a.ts')], () => true);
      assert.strictEqual(manager.pinsForDocument(file('src/a.ts'))[0].status, 'orphaned');
    } finally {
      manager.dispose();
    }
  });

  test('missing-file survives a line-tracker batch (status precedence)', () => {
    const manager = make();
    try {
      const created = manager.createPin(file('src/a.ts'), 3, 'x');
      assert.ok(created.ok);
      manager.markMissing([file('src/a.ts')]);
      manager.applyUpdates(file('src/a.ts'), [
        { pinId: created.value.id, line: 8, covered: false, contained: false, status: 'active' },
      ]);
      const pin = manager.pinsForDocument(file('src/a.ts'))[0];
      assert.strictEqual(pin.status, 'missing-file');
      assert.strictEqual(pin.line, 8, 'the line may move; the missing status wins');
    } finally {
      manager.dispose();
    }
  });

  test('rename and delete are refused in read-only mode', () => {
    const storage = new MemoryMemento();
    storage.data.set('pinpoint.state', {
      version: '2.0.0',
      folders: {
        [root.toString()]: {
          activeBranch: 'default',
          pins: {
            default: [
              {
                id: 'p1',
                uri: file('src/a.ts'),
                relativePath: 'src/a.ts',
                line: 1,
                column: 0,
                textPreview: 'x',
                status: 'active',
                createdAt: 1,
                updatedAt: 1,
              },
            ],
          },
        },
      },
    });
    const manager = new PinManager({ storage, folders: [folder], logger });
    try {
      assert.deepStrictEqual(manager.applyRenames([{ from: file('src/a.ts'), to: file('src/b.ts') }]), []);
      assert.deepStrictEqual(manager.markMissing([file('src/a.ts')]), []);
      assert.strictEqual(manager.pinsForDocument(file('src/a.ts'))[0].status, 'active');
    } finally {
      manager.dispose();
    }
  });
});

class MemoryMemento implements vscode.Memento {
  readonly data = new Map<string, unknown>();
  keys(): readonly string[] {
    return [...this.data.keys()];
  }
  get<T>(key: string, defaultValue?: T): T | undefined {
    return (this.data.has(key) ? this.data.get(key) : defaultValue) as T | undefined;
  }
  update(key: string, value: unknown): Thenable<void> {
    this.data.set(key, value);
    return Promise.resolve();
  }
}

suite('FileSystemWatch dispatch (FS-01, FS-02)', () => {
  test('a rename event rewrites pins through the manager', () => {
    const manager = make();
    const watch = new FileSystemWatch({
      pinManager: manager,
      logger,
      reconcile: () => undefined,
    });
    try {
      manager.createPin(file('src/a.ts'), 2, 'x');
      watch.applyRenames([{ from: file('src/a.ts'), to: file('src/b.ts') }]);
      assert.strictEqual(manager.pinsForDocument(file('src/b.ts')).length, 1);
    } finally {
      watch.dispose();
      manager.dispose();
    }
  });
});
