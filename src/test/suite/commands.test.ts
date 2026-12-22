import * as assert from 'assert';
import * as vscode from 'vscode';
import {
  OUTSIDE_WORKSPACE_MESSAGE,
  READ_ONLY_MESSAGE,
  UNTITLED_MESSAGE,
  emptyProfileMessage,
  formatBytes,
  parseToggleArgs,
  pinIdFrom,
  refusalNotification,
  toQuickPickItem,
  uriFrom,
} from '../../commands';
import type { Pin } from '../../pinManager';

function pin(over: Partial<Pin> = {}): Pin {
  return {
    id: 'p1',
    uri: 'file:///ws/src/b.ts',
    relativePath: 'src/b.ts',
    line: 4,
    column: 0,
    textPreview: 'const x = 1;',
    status: 'active',
    createdAt: 0,
    updatedAt: 0,
    ...over,
  };
}

suite('commands', () => {
  test('parseToggleArgs distinguishes default, explicit and invalid arguments', () => {
    assert.deepStrictEqual(parseToggleArgs(), { kind: 'default' });
    assert.deepStrictEqual(parseToggleArgs('file:///a.ts', 12), {
      kind: 'explicit',
      uri: 'file:///a.ts',
      line: 12,
    });
    for (const args of [
      ['file:///a.ts'],
      [42, 1],
      ['file:///a.ts', -1],
      ['file:///a.ts', 1.5],
      ['file:///a.ts', '3'],
      ['', 0],
    ] as unknown[][]) {
      assert.strictEqual(parseToggleArgs(...args).kind, 'invalid');
    }
  });

  test('formatBytes uses the catalogue units', () => {
    assert.strictEqual(formatBytes(512), '512 B');
    assert.strictEqual(formatBytes(128 * 1024), '128.0 KiB');
    assert.strictEqual(formatBytes(Math.round(512.5 * 1024)), '512.5 KiB');
    assert.strictEqual(formatBytes(2 * 1024 * 1024), '2.00 MiB');
  });

  test('refusalNotification maps reasons to the exact catalogue text', () => {
    assert.deepStrictEqual(refusalNotification('read-only', 0), {
      severity: 'warning',
      message: READ_ONLY_MESSAGE,
    });
    assert.deepStrictEqual(refusalNotification('untitled', 0), {
      severity: 'warning',
      message: UNTITLED_MESSAGE,
    });
    assert.deepStrictEqual(refusalNotification('outside-workspace', 0), {
      severity: 'warning',
      message: OUTSIDE_WORKSPACE_MESSAGE,
    });
    assert.deepStrictEqual(refusalNotification('budget', 600 * 1024), {
      severity: 'error',
      message: 'PinPoint storage is 600.0 KiB (limit 512 KiB). Remove unused pins to continue.',
    });
    assert.strictEqual(refusalNotification('invalid', 0), undefined);
    assert.strictEqual(refusalNotification('not-found', 0), undefined);
  });

  test('quick-pick items carry label, 1-indexed line, text and note', () => {
    const plain = toQuickPickItem(pin());
    assert.strictEqual(plain.label, 'src/b.ts');
    assert.strictEqual(plain.description, 'line 5');
    assert.strictEqual(plain.detail, 'const x = 1;');
    const noted = toQuickPickItem(pin({ note: 'check this' }));
    assert.strictEqual(noted.detail, 'const x = 1;\ncheck this');
  });

  test('empty profile message names the branch', () => {
    assert.strictEqual(emptyProfileMessage([]), 'No pins in default.');
    assert.strictEqual(emptyProfileMessage(['feature/auth']), 'No pins in feature/auth.');
    assert.strictEqual(emptyProfileMessage(['a', 'b']), 'No pins in a, b.');
  });

  test('command arguments accept both ids and tree nodes', () => {
    const pinNode = { kind: 'pin', folderUri: 'file:///ws', pinId: 'p9', fileUri: 'file:///ws/a.ts' };
    const fileNode = { kind: 'file', folderUri: 'file:///ws', uri: 'file:///ws/b.ts' };
    assert.strictEqual(pinIdFrom('p1'), 'p1');
    assert.strictEqual(pinIdFrom(pinNode), 'p9');
    assert.strictEqual(pinIdFrom(fileNode), undefined);
    assert.strictEqual(pinIdFrom(''), undefined);
    assert.strictEqual(uriFrom('file:///ws/a.ts'), 'file:///ws/a.ts');
    assert.strictEqual(uriFrom(fileNode), 'file:///ws/b.ts');
    assert.strictEqual(uriFrom(pinNode), 'file:///ws/a.ts');
    assert.strictEqual(uriFrom(undefined), undefined);
  });

  test('commands are registered and safe without an editor', async () => {
    const ext = vscode.extensions.all.find((e) => e.packageJSON?.name === 'pin-point-snippets');
    assert.ok(ext);
    await ext.activate();
    const ids = await vscode.commands.getCommands(true);
    assert.ok(ids.includes('pinpoint.togglePin'));
    assert.ok(ids.includes('pinpoint.jumpTo'));
    assert.ok(ids.includes('pinpoint.setNote'));
    assert.ok(ids.includes('pinpoint.removePin'));
    assert.ok(ids.includes('pinpoint.revealFile'));
    assert.ok(ids.includes('pinpoint.refresh'));

    // No workspace, no editor: every command resolves without throwing.
    await vscode.commands.executeCommand('pinpoint.togglePin');
    await vscode.commands.executeCommand('pinpoint.jumpTo', 'no-such-pin');
    await vscode.commands.executeCommand('pinpoint.setNote', 'no-such-pin');
    await vscode.commands.executeCommand('pinpoint.removePin');
    await vscode.commands.executeCommand('pinpoint.revealFile');
    await vscode.commands.executeCommand('pinpoint.refresh');
  });
});
