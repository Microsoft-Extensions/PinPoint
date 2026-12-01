import * as assert from 'assert';
import * as vscode from 'vscode';
import { DEFAULT_CONFIG, ConfigStore, normalizeConfig } from '../../config';
import type { Logger } from '../../log';

suite('config', () => {
  test('defaults apply when nothing is set', () => {
    assert.deepStrictEqual(normalizeConfig({}), { ...DEFAULT_CONFIG });
  });

  test('valid values pass through', () => {
    const c = normalizeConfig({
      showCodeLens: false,
      decorationStyle: 'gutter',
      debounceMs: 300,
      searchRadiusLines: 100,
    });
    assert.deepStrictEqual(c, {
      showCodeLens: false,
      decorationStyle: 'gutter',
      debounceMs: 300,
      searchRadiusLines: 100,
    });
  });

  test('debounceMs clamps, and falls back for NaN or strings', () => {
    assert.strictEqual(normalizeConfig({ debounceMs: -5 }).debounceMs, 0);
    assert.strictEqual(normalizeConfig({ debounceMs: 99999 }).debounceMs, 2000);
    assert.strictEqual(normalizeConfig({ debounceMs: Infinity }).debounceMs, 2000);
    assert.strictEqual(normalizeConfig({ debounceMs: NaN }).debounceMs, 75);
    assert.strictEqual(normalizeConfig({ debounceMs: '10' }).debounceMs, 75);
  });

  test('searchRadiusLines clamps and rounds', () => {
    assert.strictEqual(normalizeConfig({ searchRadiusLines: 12.6 }).searchRadiusLines, 13);
    assert.strictEqual(normalizeConfig({ searchRadiusLines: -1 }).searchRadiusLines, 0);
    assert.strictEqual(normalizeConfig({ searchRadiusLines: 501 }).searchRadiusLines, 500);
  });

  test('invalid enum and boolean fall back and warn', () => {
    const warnings: string[] = [];
    const c = normalizeConfig({ decorationStyle: 'loud', showCodeLens: 'yes' }, (k) =>
      warnings.push(k),
    );
    assert.strictEqual(c.decorationStyle, 'full');
    assert.strictEqual(c.showCodeLens, true);
    assert.deepStrictEqual(warnings, ['showCodeLens', 'decorationStyle']);
  });

  test('ConfigStore reads live values and re-reads on change', async () => {
    const logs: string[] = [];
    const logger: Logger = { info() {}, warn: (m) => logs.push(m), error() {} };
    const store = new ConfigStore(logger);
    const cfg = vscode.workspace.getConfiguration('pinpoint');
    const ref = store.value;
    try {
      const changed = new Promise<readonly string[]>((resolve) => {
        const d = store.onDidChange((keys) => {
          d.dispose();
          resolve(keys);
        });
      });
      await cfg.update('debounceMs', 300, vscode.ConfigurationTarget.Global);
      assert.deepStrictEqual(await changed, ['debounceMs']);
      assert.strictEqual(ref.debounceMs, 300);
      assert.strictEqual(store.value, ref);
    } finally {
      await cfg.update('debounceMs', undefined, vscode.ConfigurationTarget.Global);
      store.dispose();
    }
  });
});
