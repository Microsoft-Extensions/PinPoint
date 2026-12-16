import * as assert from 'assert';
import * as vscode from 'vscode';
import type { Logger } from '../../log';
import { PinManager, type PinChangeEvent } from '../../pinManager';

const root = vscode.Uri.file('/ws/app');
const folder: vscode.WorkspaceFolder = { uri: root, name: 'app', index: 0 };
const fileUri = vscode.Uri.joinPath(root, 'src', 'a.ts').toString();
const logger: Logger = { info() {}, warn() {}, error() {} };

function make(): { manager: PinManager; events: PinChangeEvent[] } {
  let t = 1000;
  let n = 0;
  const manager = new PinManager({
    storage: {} as vscode.Memento,
    folders: [folder],
    logger,
    clock: () => t++,
    idFactory: () => `id-${n++}`,
  });
  const events: PinChangeEvent[] = [];
  manager.onDidChangePins((e) => events.push(e));
  return { manager, events };
}

suite('PinManager', () => {
  test('creates a pin with injected id and clock, and emits added', () => {
    const { manager, events } = make();
    const result = manager.createPin(fileUri, 3, '  const x = 1;  ');
    assert.ok(result.ok);
    assert.strictEqual(result.value.id, 'id-0');
    assert.strictEqual(result.value.createdAt, 1000);
    assert.strictEqual(result.value.textPreview, 'const x = 1;');
    assert.strictEqual(result.value.branch, 'default');
    assert.deepStrictEqual(events.map((e) => e.reason), ['added']);
  });

  test('toggle on an occupied line removes instead of stacking', () => {
    const { manager } = make();
    manager.togglePin(fileUri, 3, 'x');
    const second = manager.togglePin(fileUri, 3, 'x');
    assert.deepStrictEqual(second, { ok: true, value: undefined });
    assert.strictEqual(manager.pinsForDocument(fileUri).length, 0);
  });

  test('refuses untitled, outside-workspace and invalid lines without events', () => {
    const { manager, events } = make();
    const reason = (r: { ok: boolean; reason?: string }): string | undefined => r.reason;
    assert.strictEqual(reason(manager.createPin('untitled:Untitled-1', 0, 'x')), 'untitled');
    assert.strictEqual(reason(manager.createPin('file:///elsewhere/a.ts', 0, 'x')), 'outside-workspace');
    assert.strictEqual(reason(manager.createPin(fileUri, -1, 'x')), 'invalid');
    assert.strictEqual(events.length, 0);
  });

  test('snapshots are frozen', () => {
    const { manager } = make();
    manager.createPin(fileUri, 1, 'x');
    assert.ok(Object.isFrozen(manager.pinsForDocument(fileUri)));
    assert.ok(Object.isFrozen(manager.pinsForFolder(root.toString())));
    assert.ok(Object.isFrozen(manager.pinsForDocument(fileUri)[0]));
  });

  test('applyUpdates emits exactly one event per batch', () => {
    const { manager, events } = make();
    manager.createPin(fileUri, 1, 'a');
    manager.createPin(fileUri, 2, 'b');
    events.length = 0;
    manager.applyUpdates(fileUri, [
      { pinId: 'id-0', line: 11, covered: false, contained: false },
      { pinId: 'id-1', line: 12, covered: false, contained: false },
    ]);
    assert.deepStrictEqual(events.map((e) => e.reason), ['moved']);
    assert.deepStrictEqual(manager.pinsForDocument(fileUri).map((p) => p.line), [11, 12]);
  });

  test('branch buckets are independent and switching emits bulk', () => {
    const { manager, events } = make();
    manager.createPin(fileUri, 1, 'a');
    manager.setActiveBranch(root.toString(), 'feature');
    assert.strictEqual(manager.pinsForDocument(fileUri).length, 0);
    assert.strictEqual(events[events.length - 1].reason, 'bulk');
    manager.setActiveBranch(root.toString(), 'default');
    assert.strictEqual(manager.pinsForDocument(fileUri).length, 1);
  });

  test('setNote updates and clears the note; removePin works', () => {
    const { manager } = make();
    manager.createPin(fileUri, 1, 'a');
    manager.setNote('id-0', 'hello');
    assert.strictEqual(manager.findPin('id-0')?.note, 'hello');
    manager.setNote('id-0', '');
    assert.strictEqual(manager.findPin('id-0')?.note, undefined);
    assert.deepStrictEqual(manager.removePin('id-0'), { ok: true, value: true });
    assert.deepStrictEqual(manager.removePin('id-0'), { ok: true, value: false });
  });

  test('TG-03 setTags sets, replaces and clears tags', () => {
    const { manager, events } = make();
    manager.createPin(fileUri, 1, 'a');
    manager.setActiveBranch(root.toString(), 'default');
    assert.deepStrictEqual(manager.setTags('id-0', ['review', 'api']), { ok: true, value: undefined });
    assert.deepStrictEqual(manager.findPin('id-0')?.tags, ['review', 'api']);
    assert.strictEqual(events[events.length - 1].reason, 'status');
    manager.setTags('id-0', []);
    assert.strictEqual(manager.findPin('id-0')?.tags, undefined);
    assert.deepStrictEqual(manager.setTags('id-0', ['x'.repeat(33)]), { ok: false, reason: 'invalid' });
    assert.deepStrictEqual(manager.setTags('nope', ['a']), { ok: false, reason: 'not-found' });
  });
});
