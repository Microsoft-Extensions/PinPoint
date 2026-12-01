import * as assert from 'assert';
import * as vscode from 'vscode';
import type { Logger } from '../../log';
import { PinManager, STATE_KEY, STATE_VERSION } from '../../pinManager';

const root = vscode.Uri.file('/ws/app');
const folder: vscode.WorkspaceFolder = { uri: root, name: 'app', index: 0 };
const rootKey = root.toString();
const fileUri = vscode.Uri.joinPath(root, 'src', 'a.ts').toString();
const logger: Logger = { info() {}, warn() {}, error() {} };

class FakeMemento implements vscode.Memento {
  readonly data = new Map<string, unknown>();
  updates = 0;
  keys(): readonly string[] {
    return [...this.data.keys()];
  }
  get<T>(key: string, defaultValue?: T): T | undefined {
    return (this.data.has(key) ? this.data.get(key) : defaultValue) as T | undefined;
  }
  update(key: string, value: unknown): Thenable<void> {
    this.updates++;
    this.data.set(key, JSON.parse(JSON.stringify(value ?? null)));
    return Promise.resolve();
  }
}

function make(storage: FakeMemento, flushDelayMs = 20): PinManager {
  let n = 0;
  return new PinManager({
    storage,
    folders: [folder],
    logger,
    flushDelayMs,
    idFactory: () => `id-${n++}-${Math.random()}`,
  });
}

/** Polls a condition instead of sleeping a fixed duration (testing.md §3). */
async function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`condition not met after ${String(timeoutMs)}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function rawPin(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'p1',
    uri: fileUri,
    relativePath: 'a.ts',
    line: 4,
    column: 0,
    textPreview: 'x',
    status: 'active',
    createdAt: 1,
    updatedAt: 2,
    ...over,
  };
}

suite('PinManager persistence', () => {
  test('nothing is written until the first change', async () => {
    const storage = new FakeMemento();
    const manager = make(storage);
    await manager.flush();
    assert.strictEqual(storage.updates, 0);
    manager.dispose();
  });

  test('debounced flush coalesces mutations into one write', async () => {
    const storage = new FakeMemento();
    const manager = make(storage);
    manager.createPin(fileUri, 1, 'a');
    manager.createPin(fileUri, 2, 'b');
    assert.strictEqual(storage.updates, 0);
    await waitFor(() => storage.updates === 1);
    assert.strictEqual(storage.updates, 1);
    manager.dispose();
  });

  test('round trip restores pins, branch and notes', async () => {
    const storage = new FakeMemento();
    const a = make(storage);
    const pin = a.createPin(fileUri, 7, 'hello', 'note');
    assert.ok(pin.ok);
    a.setActiveBranch(rootKey, 'feature');
    a.createPin(fileUri, 9, 'other');
    await a.flush();
    a.dispose();

    const b = make(storage);
    assert.strictEqual(b.getActiveBranch(rootKey), 'feature');
    assert.deepStrictEqual(b.pinsForDocument(fileUri).map((p) => p.line), [9]);
    b.setActiveBranch(rootKey, 'default');
    assert.strictEqual(b.pinsForDocument(fileUri)[0].note, 'note');
    b.dispose();
  });

  test('dispose flushes pending changes', () => {
    const storage = new FakeMemento();
    const manager = make(storage, 10_000);
    manager.createPin(fileUri, 1, 'a');
    manager.dispose();
    assert.ok(storage.data.has(STATE_KEY));
  });

  test('corrupt blob is quarantined and state starts empty', async () => {
    const storage = new FakeMemento();
    storage.data.set(STATE_KEY, { version: 'nope', folders: {} });
    const manager = make(storage);
    assert.strictEqual(manager.pinsForFolder(rootKey).length, 0);
    await waitFor(() => storage.keys().some((k) => k.startsWith(`${STATE_KEY}.backup.`)));
    manager.dispose();
  });

  test('validation repairs bad pins and keeps the rest', () => {
    const storage = new FakeMemento();
    storage.data.set(STATE_KEY, {
      version: STATE_VERSION,
      folders: {
        [rootKey]: {
          activeBranch: '',
          pins: {
            default: [
              rawPin(),
              rawPin({ id: 'p1', line: 9 }),
              rawPin({ id: 'p2', line: -1 }),
              rawPin({ id: 'p3', line: 5, status: 'weird', branch: 'lie' }),
              rawPin({ id: 'p4', line: 6, textPreview: 42, futureField: true }),
            ],
          },
        },
      },
    });
    const manager = make(storage);
    const pins = manager.pinsForFolder(rootKey);
    assert.deepStrictEqual(pins.map((p) => p.id), ['p1', 'p3', 'p4']);
    assert.strictEqual(pins[1].status, 'orphaned');
    assert.strictEqual(pins[1].branch, 'default');
    assert.strictEqual(pins[2].textPreview, '');
    assert.strictEqual((pins[2] as unknown as Record<string, unknown>).futureField, true);
    manager.dispose();
  });

  test('newer major is read-only and never rewritten', async () => {
    const storage = new FakeMemento();
    storage.data.set(STATE_KEY, {
      version: '2.0.0',
      folders: { [rootKey]: { activeBranch: 'default', pins: { default: [rawPin()] } } },
    });
    const manager = make(storage);
    assert.ok(manager.isReadOnly());
    assert.strictEqual(manager.pinsForFolder(rootKey).length, 1);
    const result = manager.createPin(fileUri, 1, 'a');
    assert.ok(!result.ok && result.reason === 'read-only');
    await manager.flush();
    manager.dispose();
    assert.strictEqual(storage.updates, 0);
  });

  test('folders no longer in the workspace are retained and rewritten', async () => {
    const storage = new FakeMemento();
    const gone = vscode.Uri.file('/ws/old').toString();
    storage.data.set(STATE_KEY, {
      version: STATE_VERSION,
      folders: {
        [gone]: {
          activeBranch: 'default',
          pins: { default: [rawPin({ id: 'old', uri: `${gone}/f.ts` })] },
        },
      },
    });
    const manager = make(storage);
    manager.createPin(fileUri, 1, 'a');
    await manager.flush();
    manager.dispose();
    const saved = storage.data.get(STATE_KEY) as { folders: Record<string, unknown> };
    assert.ok(gone in saved.folders);
    assert.ok(rootKey in saved.folders);
  });

  test('budget: reduced previews above 128 KiB, refusal above 512 KiB', () => {
    const storage = new FakeMemento();
    const pins = Array.from({ length: 500 }, (_, i) =>
      rawPin({ id: `b${i}`, line: i, textPreview: 'x'.repeat(200) }),
    );
    storage.data.set(STATE_KEY, {
      version: STATE_VERSION,
      folders: { [rootKey]: { activeBranch: 'default', pins: { default: pins } } },
    });
    const manager = make(storage);
    assert.ok(manager.stateSizeBytes() > 128 * 1024);
    const ok = manager.createPin(fileUri, 900, 'y'.repeat(300));
    assert.ok(ok.ok);
    assert.strictEqual(ok.value.textPreview.length, 100);
    manager.dispose();

    const big = Array.from({ length: 2000 }, (_, i) =>
      rawPin({ id: `c${i}`, line: i, textPreview: 'x'.repeat(200) }),
    );
    storage.data.set(STATE_KEY, {
      version: STATE_VERSION,
      folders: { [rootKey]: { activeBranch: 'default', pins: { default: big } } },
    });
    const full = make(storage);
    const refused = full.createPin(fileUri, 5000, 'z');
    assert.ok(!refused.ok && refused.reason === 'budget');
    const note = full.setNote('c0', 'n');
    assert.ok(!note.ok && note.reason === 'budget');
    assert.deepStrictEqual(full.removePin('c0'), { ok: true, value: true });
    full.dispose();
  });
});
