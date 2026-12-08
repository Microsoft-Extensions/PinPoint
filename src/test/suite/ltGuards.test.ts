import * as assert from 'assert';
import * as vscode from 'vscode';
import { LineTracker, arraySource, type LineUpdate, type PinSource } from '../../lineTracker';
import type { Pin } from '../../pinManager';

const URI = 'file:///ws/a.ts';

function pinAt(id: string, line: number, textPreview = `line ${line}`): Pin {
  return {
    id,
    uri: URI,
    relativePath: 'a.ts',
    line,
    column: 0,
    textPreview,
    status: 'active',
    createdAt: 0,
    updatedAt: 0,
  };
}

interface Applied {
  uri: string;
  updates: readonly LineUpdate[];
}

class FakePins implements PinSource {
  readonly applied: Applied[] = [];
  constructor(private readonly pins: Pin[] = []) {}
  pinsForDocument(uri: string): readonly Pin[] {
    return this.pins.filter((p) => p.uri === uri);
  }
  applyUpdates(uri: string, updates: readonly LineUpdate[]): void {
    this.applied.push({ uri, updates });
  }
}

const numbered = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => `line ${i}`);

interface Edit {
  sl: number;
  sc: number;
  el: number;
  ec: number;
  text: string;
}

const edit = (sl: number, sc: number, el: number, ec: number, text = ''): Edit => ({
  sl,
  sc,
  el,
  ec,
  text,
});

function changeOf(e: Edit): vscode.TextDocumentContentChangeEvent {
  return {
    range: new vscode.Range(e.sl, e.sc, e.el, e.ec),
    rangeOffset: 0,
    rangeLength: 0,
    text: e.text,
  } as vscode.TextDocumentContentChangeEvent;
}

function tracker(pins: FakePins) {
  const messages: string[] = [];
  const logger = {
    info: (m: string) => messages.push(m),
    warn: (m: string) => messages.push(m),
    error: (m: string) => messages.push(m),
  };
  const t = new LineTracker({
    pinManager: pins,
    config: { showCodeLens: true, decorationStyle: 'full', debounceMs: 75, searchRadiusLines: 25 },
    logger,
    radiusFor: () => 25,
  });
  return { tracker: t, messages };
}

function batch(version: number, edits: Edit[], lines: readonly string[]) {
  return {
    uri: URI,
    version,
    changes: edits.map(changeOf),
    source: arraySource(lines),
  };
}

suite('LineTracker batch guards', () => {
  test('one applyUpdates per batch, whatever the change count', () => {
    const pins = new FakePins([pinAt('p', 10)]);
    const { tracker: t } = tracker(pins);
    const accepted = t.applyBatch(
      batch(2, [edit(1, 0, 1, 0, 'a\n'), edit(2, 0, 2, 0, 'b\n'), edit(3, 0, 4, 0)], numbered(20)),
    );
    assert.strictEqual(accepted, true);
    assert.strictEqual(pins.applied.length, 1);
    t.dispose();
  });

  test('LT-13: re-delivering the same document version is a no-op', () => {
    const pins = new FakePins([pinAt('p', 10)]);
    const { tracker: t } = tracker(pins);
    const input = batch(5, [edit(0, 0, 0, 0, 'x\n')], numbered(20));
    assert.strictEqual(t.applyBatch(input), true);
    assert.strictEqual(t.applyBatch(input), false);
    assert.strictEqual(t.applyBatch(batch(4, [edit(0, 0, 0, 0, 'x\n')], numbered(20))), false);
    assert.strictEqual(pins.applied.length, 1);
    t.dispose();
  });

  test('LT-15: a reopened document starts a new version sequence', () => {
    const pins = new FakePins([pinAt('p', 10)]);
    const { tracker: t } = tracker(pins);
    assert.strictEqual(t.applyBatch(batch(50, [edit(0, 0, 0, 0, 'x\n')], numbered(20))), true);
    t.forget(URI); // what onDidCloseTextDocument / onDidOpenTextDocument do
    assert.strictEqual(t.applyBatch(batch(2, [edit(0, 0, 0, 0, 'x\n')], numbered(21))), true);
    assert.strictEqual(pins.applied.length, 2);
    t.dispose();
  });

  test('empty change sets and pin-less documents do no work', () => {
    const empty = new FakePins([]);
    const { tracker: t } = tracker(empty);
    assert.strictEqual(t.applyBatch(batch(1, [], numbered(10))), false);
    assert.strictEqual(t.applyBatch(batch(2, [edit(0, 0, 0, 0, 'x\n')], numbered(10))), false);
    assert.strictEqual(empty.applied.length, 0);
    // The version was still recorded, so a redelivery is ignored.
    assert.strictEqual(t.applyBatch(batch(2, [edit(0, 0, 0, 0, 'x\n')], numbered(10))), false);
    t.dispose();
  });

  test('overlapping ranges fall back to the whole-document search', () => {
    const pins = new FakePins([pinAt('p', 5, 'line 5')]);
    const lines = numbered(10);
    const { tracker: t, messages } = tracker(pins);
    const accepted = t.applyBatch(batch(3, [edit(1, 0, 4, 0), edit(2, 0, 3, 0)], lines));
    assert.strictEqual(accepted, true);
    assert.strictEqual(pins.applied.length, 1);
    assert.strictEqual(pins.applied[0].updates.length, 1);
    assert.strictEqual(pins.applied[0].updates[0].line, 5);
    assert.ok(messages.some((m) => m.includes('overlapping ranges')));
    t.dispose();
  });

  test('a normal batch moves the pin through the registry in one call', () => {
    const pins = new FakePins([pinAt('p', 5, 'line 5')]);
    const { tracker: t } = tracker(pins);
    const after = ['a', 'b', ...numbered(20)];
    t.applyBatch(batch(7, [edit(0, 0, 0, 0, 'a\nb\n')], after));
    assert.strictEqual(pins.applied.length, 1);
    assert.deepStrictEqual(
      pins.applied[0].updates.map((u) => u.line),
      [7],
    );
    t.dispose();
  });
});
