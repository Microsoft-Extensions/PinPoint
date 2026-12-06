import * as assert from 'assert';
import { DEFAULT_CONFIG } from '../../config';
import type { Logger } from '../../log';
import { RenderScheduler } from '../../renderScheduler';

const logger: Logger = { info() {}, warn() {}, error() {} };
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function makeScheduler(debounceMs = 10): RenderScheduler {
  return new RenderScheduler({ config: { ...DEFAULT_CONFIG, debounceMs }, logger });
}

suite('render scheduler', () => {
  test('UI-08: coalesces decoration renders per URI and keeps the latest callback', async () => {
    const scheduler = makeScheduler(10);
    const calls: string[] = [];
    try {
      scheduler.scheduleDecoration('a', () => calls.push('first'));
      scheduler.scheduleDecoration('a', () => calls.push('second'));
      scheduler.scheduleDecoration('b', () => calls.push('b'));
      await wait(60);
      assert.deepStrictEqual(calls.sort(), ['b', 'second']);
    } finally {
      scheduler.dispose();
    }
  });

  test('flushNow runs pending work immediately and cancels the timers', async () => {
    const scheduler = makeScheduler(10);
    const calls: string[] = [];
    try {
      scheduler.scheduleDecoration('a', () => calls.push('decoration'));
      scheduler.scheduleTree(() => calls.push('tree'));
      scheduler.scheduleCodeLens(() => calls.push('lens'));
      scheduler.flushNow();
      assert.deepStrictEqual(calls, ['decoration', 'tree', 'lens']);
      await wait(30);
      assert.deepStrictEqual(calls, ['decoration', 'tree', 'lens']);
    } finally {
      scheduler.dispose();
    }
  });

  test('tree lane ignores a second refresh while one is pending', async () => {
    const scheduler = makeScheduler();
    const calls: string[] = [];
    try {
      scheduler.scheduleTree(() => calls.push('first'));
      scheduler.scheduleTree(() => calls.push('second'));
      await wait(260);
      assert.deepStrictEqual(calls, ['first']);
    } finally {
      scheduler.dispose();
    }
  });

  test('CodeLens lane coalesces multiple refreshes into one microtask', async () => {
    const scheduler = makeScheduler();
    let calls = 0;
    try {
      scheduler.scheduleCodeLens(() => (calls += 1));
      scheduler.scheduleCodeLens(() => (calls += 1));
      await Promise.resolve();
      assert.strictEqual(calls, 2, 'both callbacks run once, in one coalesced batch');
      scheduler.scheduleCodeLens(() => (calls += 1));
      await Promise.resolve();
      assert.strictEqual(calls, 3);
    } finally {
      scheduler.dispose();
    }
  });

  test('dispose cancels pending callbacks without running them', async () => {
    const scheduler = makeScheduler(10);
    let calls = 0;
    scheduler.scheduleDecoration('a', () => (calls += 1));
    scheduler.scheduleTree(() => (calls += 1));
    scheduler.dispose();
    await wait(230);
    assert.strictEqual(calls, 0);
  });

  test('a throwing callback is logged, not propagated', async () => {
    const errors: string[] = [];
    const scheduler = new RenderScheduler({
      config: { ...DEFAULT_CONFIG, debounceMs: 0 },
      logger: { info() {}, warn() {}, error: (m) => errors.push(m) },
    });
    try {
      scheduler.scheduleDecoration('a', () => {
        throw new Error('boom');
      });
      await wait(20);
      assert.strictEqual(errors.length, 1);
    } finally {
      scheduler.dispose();
    }
  });
});
