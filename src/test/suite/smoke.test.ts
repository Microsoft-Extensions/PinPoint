import * as assert from 'assert';
import * as vscode from 'vscode';
import type { PinPointApi } from '../../extension';

suite('smoke', () => {
  test('activates with an empty registry', async () => {
    const ext = vscode.extensions.all.find((e) => e.packageJSON?.name === 'pin-point-snippets');
    assert.ok(ext, 'PinPoint extension is installed in the test host');
    const api = (await ext.activate()) as PinPointApi;
    assert.strictEqual(ext.isActive, true);
    assert.strictEqual(api.getPinCount(), 0);
  });

  test('a throw inside a guarded handler is swallowed', async () => {
    await vscode.commands.executeCommand('pinpoint.dev.throw');
  });
});
