import * as assert from 'assert';
import type { Logger } from '../../log';
import { RenderMetrics, percentile, RENDER_BUDGET_MS } from '../../renderMetrics';

function logger(): { warnings: string[]; value: Logger } {
  const warnings: string[] = [];
  return {
    warnings,
    value: { info() {}, warn: (message) => warnings.push(message), error() {} },
  };
}

suite('render metrics', () => {
  test('percentile uses nearest rank and ignores order', () => {
    assert.strictEqual(percentile([], 0.95), 0);
    assert.strictEqual(percentile([5], 0.95), 5);
    assert.strictEqual(percentile([9, 1, 5, 3, 7], 0.5), 5);
    assert.strictEqual(percentile([9, 1, 5, 3, 7], 0.95), 9);
  });

  test('logs once when the rolling p95 crosses the budget, then re-arms after recovery', () => {
    const log = logger();
    const metrics = new RenderMetrics({ logger: log.value, windowSize: 10, budgetMs: 8 });
    for (let i = 0; i < 10; i += 1) {
      metrics.record(4);
    }
    assert.strictEqual(log.warnings.length, 0, 'inside budget is quiet');

    for (let i = 0; i < 9; i += 1) {
      metrics.record(20);
    }
    metrics.record(20);
    assert.strictEqual(log.warnings.length, 1, 'one summary per over-budget streak');
    assert.ok(log.warnings[0].includes('p95'), log.warnings[0]);
    assert.ok(log.warnings[0].includes(`${RENDER_BUDGET_MS}`), log.warnings[0]);

    for (let i = 0; i < 10; i += 1) {
      metrics.record(4);
    }
    for (let i = 0; i < 10; i += 1) {
      metrics.record(20);
    }
    assert.strictEqual(log.warnings.length, 2, 'recovery re-arms the report');
  });

  test('ignores non-finite samples and reports its window contents', () => {
    const log = logger();
    const metrics = new RenderMetrics({ logger: log.value, windowSize: 3, budgetMs: 8 });
    metrics.record(Number.NaN);
    metrics.record(-1);
    assert.strictEqual(metrics.count, 0);
    metrics.record(2);
    metrics.record(3);
    assert.strictEqual(metrics.count, 2);
    assert.strictEqual(metrics.p95, 3);
    assert.deepStrictEqual(log.warnings, []);
  });
});
