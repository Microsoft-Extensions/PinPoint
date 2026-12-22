import * as assert from 'assert';
import type * as vscode from 'vscode';
import {
  aboveDelta,
  arraySource,
  computeUpdates,
  findNearestMatch,
  isCovered,
  previewMatches,
  mapInside,
  rangesOverlap,
  reconcile,
  searchDocument,
  sortChanges,
  toChangeInfo,
  type ChangeInfo,
} from '../../lineTracker';
import { normalizePreview, type Pin } from '../../pinManager';

/** Unit layer: no vscode values, no editor, no clock (testing.md §1). */
function change(sl: number, sc: number, el: number, ec: number, text = ''): ChangeInfo {
  return {
    sl,
    sc,
    el,
    ec,
    insertedLines: (text.match(/\n/g) ?? []).length,
    removedLines: el - sl,
  };
}

function contentChange(
  sl: number,
  sc: number,
  el: number,
  ec: number,
  text: string,
): vscode.TextDocumentContentChangeEvent {
  return {
    range: {
      start: { line: sl, character: sc },
      end: { line: el, character: ec },
    },
    rangeOffset: 0,
    rangeLength: 0,
    text,
  } as unknown as vscode.TextDocumentContentChangeEvent;
}

function pinAt(id: string, line: number, textPreview = `line ${line}`): Pin {
  return {
    id,
    uri: 'file:///ws/a.ts',
    relativePath: 'a.ts',
    line,
    column: 0,
    textPreview,
    status: 'active',
    createdAt: 0,
    updatedAt: 0,
  };
}

/** Applies changes to their own pre-batch text, as VS Code does, to check A1 (LT-00). */
function applyToText(text: string, changes: { change: ChangeInfo; text: string }[]): string {
  const offset = (s: string, line: number, character: number): number => {
    let index = 0;
    for (let l = 0; l < line; l++) {
      const next = s.indexOf('\n', index);
      index = next === -1 ? s.length : next + 1;
    }
    return index + character;
  };
  const sorted = [...changes].sort(
    (a, b) => b.change.sl - a.change.sl || b.change.sc - a.change.sc,
  );
  let result = text;
  for (const { change: c, text: inserted } of sorted) {
    const from = offset(result, c.sl, c.sc);
    const to = offset(result, c.el, c.ec);
    result = result.slice(0, from) + inserted + result.slice(to);
  }
  return result;
}

const numbered = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => `line ${i}`);

function run(
  pins: Pin[],
  changes: ChangeInfo[],
  after: string[],
  radius = 25,
  options: { disableDrift?: boolean; driftLimit?: number; changedLines?: Set<number> } = {},
) {
  const updates = computeUpdates(pins, changes);
  const result = reconcile(pins, updates, arraySource(after), { radius, ...options });
  return {
    ...result,
    get: (id: string) => result.updates.find((u) => u.pinId === id),
  };
}

suite('lineTracker', () => {
  test('toChangeInfo counts newlines only', () => {
    assert.deepStrictEqual(toChangeInfo(contentChange(2, 3, 5, 1, 'a\nb\r\nc')), {
      sl: 2,
      sc: 3,
      el: 5,
      ec: 1,
      insertedLines: 2,
      removedLines: 3,
    });
  });

  test('isCovered: only when the terminating newline is removed', () => {
    // Whole line deleted.
    assert.strictEqual(isCovered(41, change(41, 0, 42, 0)), true);
    // Interior line of a deleted block.
    assert.strictEqual(isCovered(7, change(3, 0, 9, 0, 'a\nb')), true);
    // Backspace at start of the next line merges L into L-1; L's content survives (LT-03).
    assert.strictEqual(isCovered(41, change(40, 9, 41, 0)), false);
    // Selecting a line's text: the line survives (LT-09).
    assert.strictEqual(isCovered(7, change(7, 0, 7, 20)), false);
    // Mid-line edit.
    assert.strictEqual(isCovered(7, change(6, 4, 6, 4, 'abc')), false);
  });

  test('mapInside covers every row of the mapping table', () => {
    assert.deepStrictEqual(mapInside(5, change(10, 0, 10, 0, 'a\nb')), {
      line: 5,
      covered: false,
    });
    assert.deepStrictEqual(mapInside(10, change(10, 5, 10, 10, 'x')), {
      line: 10,
      covered: false,
    });
    assert.deepStrictEqual(mapInside(41, change(41, 0, 42, 0)), {
      line: 41,
      covered: true,
    });
    assert.deepStrictEqual(mapInside(7, change(3, 0, 9, 0, 'a\nb\n')), {
      line: 5,
      covered: true,
    });
    assert.deepStrictEqual(mapInside(42, change(41, 0, 42, 0)), {
      line: 41,
      covered: false,
    });
    assert.deepStrictEqual(mapInside(50, change(40, 0, 42, 0)), {
      line: 48,
      covered: false,
    });
    assert.deepStrictEqual(mapInside(7, change(7, 0, 7, 20, 'new')), {
      line: 7,
      covered: false,
    });
  });

  test('LT-01: inserting ten lines above moves the pin from 42 to 52', () => {
    const updates = computeUpdates([pinAt('p', 42)], [change(10, 0, 10, 0, 'x\n'.repeat(10))]);
    assert.deepStrictEqual(updates, [
      { pinId: 'p', line: 52, covered: false, contained: false },
    ]);
  });

  test('LT-00: a three-change batch maps against pre-batch coordinates', () => {
    const text = numbered(20).join('\n');
    // Insert two lines at 2, replace line 8 with a single line, delete line 14.
    const edits = [
      { change: change(2, 0, 2, 0, 'new a\nnew b\n'), text: 'new a\nnew b\n' },
      { change: change(8, 0, 9, 0, 'replaced 8\n'), text: 'replaced 8\n' },
      { change: change(14, 0, 15, 0), text: '' },
    ];
    const changes = edits.map((e) => e.change);
    assert.strictEqual(rangesOverlap(changes), false);
    assert.deepStrictEqual(
      sortChanges([...changes].reverse()),
      sortChanges(changes),
      'sorting removes delivery-order dependence (I6)',
    );

    const updated = computeUpdates([pinAt('p1', 5), pinAt('p2', 12)], [...changes].reverse());
    assert.deepStrictEqual(updated.map((u) => u.line), [7, 14]);

    const after = applyToText(text, edits).split('\n');
    assert.strictEqual(after[7], 'line 5');
    assert.strictEqual(after[14], 'line 12');
  });

  test('LT-05: insert above plus delete below shift by the summed delta, once', () => {
    const changes = [change(10, 0, 10, 0, 'x\n'.repeat(10)), change(30, 0, 31, 0)];
    const forward = computeUpdates([pinAt('p', 42)], changes);
    const reversed = computeUpdates([pinAt('p', 42)], [...changes].reverse());
    assert.deepStrictEqual(forward, reversed);
    assert.strictEqual(forward[0].line, 51);
    assert.strictEqual(aboveDelta(42, changes), 9);
  });

  test('a pin on an edited line stays put and is marked contained', () => {
    const updates = computeUpdates([pinAt('p', 7)], [change(6, 4, 6, 4, 'abc')]);
    assert.deepStrictEqual(updates, [
      { pinId: 'p', line: 7, covered: false, contained: false },
    ]);
    const onLine = computeUpdates([pinAt('p', 7)], [change(7, 0, 7, 20, 'new')]);
    assert.deepStrictEqual(onLine, [
      { pinId: 'p', line: 7, covered: false, contained: true },
    ]);
  });

  test('lines never go negative', () => {
    const updates = computeUpdates([pinAt('p', 0)], [change(0, 0, 1, 0, 'x\n')]);
    assert.ok(updates[0].line >= 0);
    assert.deepStrictEqual(computeUpdates([], [change(0, 0, 1, 0)]), []);
  });

  test('LT-03: backspace merge keeps the upper pin and orphans the merged lower one', () => {
    const before = ['head', 'line 40', 'line 41', 'tail'];
    const after = ['head', 'line 40line 41', 'tail'];
    const updates = computeUpdates([pinAt('upper', 1), pinAt('lower', 2)], [change(1, 7, 2, 0)]);
    const result = reconcile(
      [pinAt('upper', 1), pinAt('lower', 2)],
      updates,
      arraySource(after),
      { radius: 25 },
    );
    const byId = new Map(result.updates.map((u) => [u.pinId, u]));
    assert.strictEqual(byId.get('upper')?.line, 1);
    assert.strictEqual(byId.get('upper')?.status, undefined);
    assert.strictEqual(byId.get('lower')?.line, 1);
    assert.strictEqual(byId.get('lower')?.status, 'orphaned');
    assert.deepStrictEqual(before, ['head', 'line 40', 'line 41', 'tail']);
  });

  test('rangesOverlap detects A1 violations', () => {
    assert.strictEqual(rangesOverlap([change(1, 0, 5, 0), change(3, 0, 4, 0)]), true);
    assert.strictEqual(rangesOverlap([change(1, 0, 3, 0), change(3, 0, 4, 0)]), false);
    assert.strictEqual(rangesOverlap([change(1, 0, 3, 4), change(3, 2, 4, 0)]), true);
  });

  test('findNearestMatch prefers nearest, then the lower line, and skips claimed lines', () => {
    const lines = ['a', 'target', '', 'b', 'target', 'c', 'target'];
    assert.strictEqual(findNearestMatch(lines, 'target', 4, 10, new Set()), 4);
    assert.strictEqual(findNearestMatch(lines, 'target', 3, 10, new Set()), 4);
    assert.strictEqual(findNearestMatch(lines, 'target', 2, 2, new Set()), 1);
    assert.strictEqual(findNearestMatch(lines, 'target', 2, 2, new Set([1])), 4);
    assert.strictEqual(findNearestMatch(lines, 'target', 0, 10, new Set([1, 4, 6])), undefined);
    assert.strictEqual(findNearestMatch(lines, 'missing', 3, 10, new Set()), undefined);
    assert.strictEqual(findNearestMatch(lines, '', 3, 10, new Set()), undefined);
    // Trimmed comparison and clamping at the document edges.
    assert.strictEqual(findNearestMatch(['  target  '], 'target', 0, 0, new Set()), 0);
    assert.strictEqual(findNearestMatch(lines, 'c', 99, 5, new Set()), 5);
  });
});

suite('reconciliation', () => {
  test('LT-02: deleting the pinned line orphans it at the estimate', () => {
    const before = numbered(48);
    const after = before.filter((_, i) => i !== 41);
    const r = run([pinAt('p', 41)], [change(41, 0, 42, 0)], after);
    assert.strictEqual(r.get('p')?.line, 41);
    assert.strictEqual(r.get('p')?.status, 'orphaned');
  });

  test('LT-04: retry restores an orphan whose text came back', () => {
    const r = run([{ ...pinAt('p', 41), status: 'orphaned' }], [
      change(41, 0, 41, 0, 'line 41\n'),
    ], numbered(48));
    assert.strictEqual(r.get('p')?.line, 41);
    assert.strictEqual(r.get('p')?.status, 'active');
  });

  test('LT-06: cut and paste eight lines lower is re-anchored', () => {
    const before = numbered(30);
    before[5] = 'the pinned line';
    const after = before.filter((_, i) => i !== 5);
    after.splice(13, 0, 'the pinned line');
    const r = run([pinAt('p', 5, 'the pinned line')], [
      change(5, 0, 6, 0),
      change(13, 0, 13, 0, 'the pinned line\n'),
    ], after);
    assert.strictEqual(r.get('p')?.status, 'active');
    assert.strictEqual(r.get('p')?.line, 13);
  });

  test('LT-14: a truncated long-line preview still matches its line', () => {
    const long = `const value = ${'x'.repeat(300)};`;
    assert.strictEqual(previewMatches(long, normalizePreview(long)), true);
    assert.strictEqual(previewMatches(`  ${long}  `, normalizePreview(long, 100)), true);
    assert.strictEqual(previewMatches(`const other = ${'x'.repeat(300)};`, normalizePreview(long)), false);
    assert.strictEqual(previewMatches('short line', 'short line'), true);
    assert.strictEqual(previewMatches('short', 'short line'), false);
  });

  test('LT-14: cut and paste of a long pinned line is re-anchored', () => {
    const long = `const value = ${'x'.repeat(300)};`;
    const before = numbered(30);
    before[5] = long;
    const after = before.filter((_, i) => i !== 5);
    after.splice(13, 0, long);
    const r = run([pinAt('p', 5, normalizePreview(long))], [
      change(5, 0, 6, 0),
      change(13, 0, 13, 0, `${long}\n`),
    ], after);
    assert.strictEqual(r.get('p')?.status, 'active');
    assert.strictEqual(r.get('p')?.line, 13);
  });

  test('LT-14: a branch-switch search keeps a long pinned line in place', () => {
    const long = `const value = ${'x'.repeat(300)};`;
    const lines = numbered(20);
    lines[5] = long;
    const [u] = searchDocument([pinAt('p', 5, normalizePreview(long))], arraySource(lines), 25);
    assert.strictEqual(u.status, 'active');
    assert.strictEqual(u.line, 5);
  });

  test('LT-07: drift correction follows text moved by a formatter', () => {
    const after = numbered(20);
    after[8] = 'line 5';
    after[5] = 'reflowed';
    const r = run([pinAt('p', 5)], [change(0, 0, 0, 0, 'x\n')], after);
    assert.strictEqual(r.get('p')?.status, undefined);
    assert.strictEqual(r.get('p')?.line, 8);
  });

  test('drift never destroys: text gone means stay active at the mapped line', () => {
    const after = numbered(20);
    after[5] = 'rewritten';
    const r = run([pinAt('p', 5)], [change(0, 0, 0, 0, 'x\n')], after);
    assert.strictEqual(r.get('p')?.status, undefined);
    assert.strictEqual(r.get('p')?.line, 6);
  });

  test('LT-08: appending to the pinned line refreshes the preview in place', () => {
    const after = numbered(10);
    after[3] = 'line 3 // note';
    const r = run([pinAt('p', 3)], [change(3, 6, 3, 6, ' // note')], after);
    assert.strictEqual(r.get('p')?.line, 3);
    assert.strictEqual(r.get('p')?.status, undefined);
    assert.strictEqual(r.get('p')?.textPreview, 'line 3 // note');
  });

  test('LT-09: replacing the pinned line refreshes the preview in place', () => {
    const replaced = numbered(10);
    replaced[3] = 'completely different';
    const r = run([pinAt('p', 3)], [change(3, 0, 3, 6, 'completely different')], replaced);
    assert.strictEqual(r.get('p')?.line, 3);
    assert.strictEqual(r.get('p')?.status, undefined);
    assert.strictEqual(r.get('p')?.textPreview, 'completely different');
  });

  test('LT-10: nearest duplicate wins, ties resolve to the lower line', () => {
    const after = ['a', 'dup', 'b', 'c', 'd', 'dup', 'e'];
    const nearest = run([pinAt('p', 0, 'dup')], [change(0, 0, 1, 0)], after);
    assert.strictEqual(nearest.get('p')?.line, 1);

    // Matches at 3 and 7 are equidistant from the estimate of 5: the lower line wins.
    const tie = ['a', 'b', 'c', 'dup', 'e', 'f', 'g', 'dup', 'h'];
    const tied = run([pinAt('p', 5, 'dup')], [change(5, 0, 6, 0)], tie, 25);
    assert.strictEqual(tied.get('p')?.line, 3);
  });

  test('LT-11: text beyond the radius is orphaned, not relocated', () => {
    const after = numbered(80);
    after[70] = 'line 5';
    after[5] = 'moved away';
    const r = run([pinAt('p', 5)], [change(5, 0, 6, 0)], after, 25);
    assert.strictEqual(r.get('p')?.status, 'orphaned');
    assert.strictEqual(r.get('p')?.line, 5);
  });

  test('LT-12: a re-anchor target holding an active pin orphans the mover', () => {
    const updates = computeUpdates([{ ...pinAt('mover', 0, 'dup'), line: 0 }], [
      change(0, 0, 1, 0),
    ]);
    const result = reconcile(
      [pinAt('holder', 1, 'dup'), pinAt('mover', 0, 'dup')],
      [{ pinId: 'holder', line: 1, covered: false, contained: false }, ...updates],
      arraySource(['a', 'dup', 'b']),
      { radius: 25 },
    );
    const mover = result.updates.find((u) => u.pinId === 'mover');
    const holder = result.updates.find((u) => u.pinId === 'holder');
    assert.strictEqual(mover?.status, 'orphaned');
    assert.strictEqual(holder?.line, 1);
    assert.strictEqual(holder?.status, undefined);
  });

  test('orphan retry never steals an occupied line', () => {
    const pins = [
      pinAt('holder', 1, 'dup'),
      { ...pinAt('orphan', 3, 'dup'), status: 'orphaned' as const },
    ];
    const updates = [
      { pinId: 'holder', line: 1, covered: false, contained: false },
      { pinId: 'orphan', line: 3, covered: false, contained: false },
    ];
    const result = reconcile(pins, updates, arraySource(['a', 'dup', 'b', 'c']), { radius: 25 });
    assert.strictEqual(result.updates.find((u) => u.pinId === 'orphan')?.status, 'orphaned');
  });

  test('drift correction can be disabled for huge documents or profiles', () => {
    const after = numbered(20);
    after[8] = 'line 5';
    after[5] = 'reflowed';
    const r = run([pinAt('p', 5)], [change(0, 0, 0, 0, 'x\n')], after, 25, { disableDrift: true });
    assert.strictEqual(r.driftSkipped, true);
    assert.strictEqual(r.get('p')?.line, 6);
    assert.strictEqual(r.get('p')?.status, undefined);
  });

  test('above the drift pin limit only changed lines are checked', () => {
    const after = numbered(20);
    after[8] = 'line 5';
    after[5] = 'reflowed';
    const skipped = run([pinAt('p', 5)], [change(0, 0, 0, 0, 'x\n')], after, 25, {
      driftLimit: 0,
    });
    assert.strictEqual(skipped.get('p')?.line, 6);
    const limited = run([pinAt('p', 5)], [change(0, 0, 0, 0, 'x\n')], after, 25, {
      driftLimit: 0,
      changedLines: new Set([6]),
    });
    assert.strictEqual(limited.get('p')?.line, 8);
  });

  test('missing-file pins are never moved by reconciliation', () => {
    const r = run([{ ...pinAt('p', 5), status: 'missing-file' as const }], [
      change(0, 0, 0, 0, 'x\n'),
    ], numbered(20));
    assert.strictEqual(r.get('p')?.line, 6);
    assert.strictEqual(r.get('p')?.status, undefined);
  });
});

suite('searchDocument (branch switch / rename reconciliation)', () => {
  test('keeps a pin on its line when the text still matches', () => {
    const updates = searchDocument([pinAt('p', 5)], arraySource(numbered(20)), 25);
    assert.strictEqual(updates[0].line, 5);
    assert.strictEqual(updates[0].status, 'active');
  });

  test('re-anchors to the nearest matching line within the radius', () => {
    const lines = numbered(20);
    lines[9] = 'line 5';
    lines[5] = 'moved away';
    const updates = searchDocument([pinAt('p', 5)], arraySource(lines), 25);
    assert.strictEqual(updates[0].line, 9);
    assert.strictEqual(updates[0].status, 'active');
  });

  test('orphans a pin whose text is gone', () => {
    const updates = searchDocument([pinAt('p', 5)], arraySource(['a', 'b', 'c']), 2);
    assert.strictEqual(updates[0].status, 'orphaned');
  });

  test('leaves a missing-file pin untouched', () => {
    const updates = searchDocument(
      [{ ...pinAt('p', 5), status: 'missing-file' as const }],
      arraySource(numbered(20)),
      25,
    );
    assert.strictEqual(updates[0].line, 5);
    assert.strictEqual(updates[0].status, undefined);
  });
});
