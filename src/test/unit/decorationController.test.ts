import * as assert from 'assert';
import * as vscode from 'vscode';
import {
  activeHintLine,
  buildDecorationPlan,
  mediaUri,
  pinCommandLink,
  pinHover,
} from '../../decorationController';
import type { Pin } from '../../pinManager';

function pin(overrides: Partial<Pin> = {}): Pin {
  return {
    id: 'p1',
    uri: 'file:///ws/a.ts',
    relativePath: 'a.ts',
    line: 40,
    column: 0,
    textPreview: 'const answer = 42;',
    status: 'active',
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

suite('decoration plan', () => {
  test('UI-03: an active pin contributes a gutter icon and a line highlight', () => {
    const plan = buildDecorationPlan([pin({ line: 40 })], 100, 'full');
    assert.deepStrictEqual(
      plan.active.map((item) => item.line),
      [40],
    );
    assert.deepStrictEqual(
      plan.highlights.map((item) => item.line),
      [40],
    );
    assert.strictEqual(plan.orphaned.length, 0);
    assert.strictEqual(plan.notes.length, 0);
  });

  test('UI-04: an orphaned pin contributes the orphaned icon and no highlight', () => {
    const plan = buildDecorationPlan([pin({ line: 12, status: 'orphaned' })], 100, 'full');
    assert.deepStrictEqual(
      plan.orphaned.map((item) => item.line),
      [12],
    );
    assert.strictEqual(plan.active.length, 0);
    assert.strictEqual(plan.highlights.length, 0);
  });

  test('a missing-file pin uses the orphaned icon and gets no note suffix', () => {
    const plan = buildDecorationPlan(
      [pin({ line: 3, status: 'missing-file', note: 'gone' })],
      100,
      'full',
    );
    assert.deepStrictEqual(
      plan.orphaned.map((item) => item.line),
      [3],
    );
    assert.strictEqual(plan.notes.length, 0);
  });

  test('notes: active pins get the indented suffix, orphaned pins get the bare note', () => {
    const plan = buildDecorationPlan(
      [
        pin({ id: 'a', line: 5, note: 'active note' }),
        pin({ id: 'o', line: 9, status: 'orphaned', note: 'orphan note' }),
      ],
      100,
      'full',
    );
    assert.deepStrictEqual(
      plan.notes.map((note) => ({ line: note.line, text: note.text })),
      [
        { line: 5, text: '  active note' },
        { line: 9, text: 'orphan note' },
      ],
    );
  });

  test('lines are clamped to the current document, including orphaned lines', () => {
    const plan = buildDecorationPlan(
      [
        pin({ id: 'high', line: 500 }),
        pin({ id: 'low', line: -5, status: 'orphaned' }),
      ],
      20,
      'full',
    );
    assert.deepStrictEqual(
      plan.active.map((item) => item.line),
      [19],
    );
    assert.deepStrictEqual(
      plan.orphaned.map((item) => item.line),
      [0],
    );
    assert.deepStrictEqual(
      plan.highlights.map((item) => item.line),
      [19],
    );
  });

  test('gutter style keeps icons but drops highlights and notes', () => {
    const plan = buildDecorationPlan(
      [
        pin({ id: 'a', line: 1, note: 'active note' }),
        pin({ id: 'o', line: 2, status: 'orphaned', note: 'orphan note' }),
      ],
      10,
      'gutter',
    );
    assert.deepStrictEqual(
      plan.active.map((item) => item.line),
      [1],
    );
    assert.deepStrictEqual(
      plan.orphaned.map((item) => item.line),
      [2],
    );
    assert.strictEqual(plan.highlights.length, 0);
    assert.strictEqual(plan.notes.length, 0);
  });

  test('UI-05: none style clears every decoration channel', () => {
    const plan = buildDecorationPlan(
      [
        pin({ id: 'a', line: 1, note: 'active note' }),
        pin({ id: 'o', line: 2, status: 'orphaned' }),
        pin({ id: 'm', line: 3, status: 'missing-file' }),
      ],
      10,
      'none',
    );
    assert.deepStrictEqual(plan, {
      active: [],
      orphaned: [],
      highlights: [],
      notes: [],
    });
  });

  test('hover text is plain, escaped, and cannot carry command links', () => {
    const md = pinHover(pin({ note: 'see [this](command:evil.run)' }));
    assert.strictEqual(md.isTrusted, false);
    assert.ok(md.value.includes('Pinned'), md.value);
    assert.ok(!md.value.includes('](command:'), md.value);
  });
});

suite('active-line hint', () => {
  test('appears on a cursor line with no pin', () => {
    assert.strictEqual(activeHintLine([pin({ line: 40 })], 12, 100, 'full'), 12);
  });

  test('is hidden when the cursor line already holds any pin', () => {
    assert.strictEqual(activeHintLine([pin({ line: 12 })], 12, 100, 'full'), undefined);
    assert.strictEqual(
      activeHintLine([pin({ line: 12, status: 'orphaned' })], 12, 100, 'full'),
      undefined,
    );
  });

  test('is kept by the gutter style and removed by none', () => {
    assert.strictEqual(activeHintLine([], 4, 20, 'gutter'), 4);
    assert.strictEqual(activeHintLine([], 4, 20, 'none'), undefined);
  });

  test('clamps the cursor line to the document', () => {
    assert.strictEqual(activeHintLine([], 500, 10, 'full'), 9);
    assert.strictEqual(activeHintLine([pin({ line: 500 })], 500, 10, 'full'), undefined);
  });

  test('command link carries the command URI, URI and line, and is trusted for icons', () => {
    const md = pinCommandLink('file:///ws/a%20b.ts', 7);
    const args = encodeURIComponent(JSON.stringify(['file:///ws/a%20b.ts', 7]));
    assert.strictEqual(md.value, `[$(pin) Pin this line](command:pinpoint.togglePin?${args})`);
    assert.strictEqual(md.isTrusted, true);
    assert.strictEqual(md.supportThemeIcons, true);
    assert.strictEqual(md.supportHtml, false);
  });
});

suite('media assets', () => {
  test('UI-09: asset URIs keep the extension host scheme, not a local file path', () => {
    const remoteExtension = vscode.Uri.parse('vscode-remote://ssh-remote+host/home/user/pinpoint');
    const uri = mediaUri(remoteExtension, 'pin-solid.svg');
    assert.strictEqual(uri.scheme, 'vscode-remote');
    assert.strictEqual(uri.authority, 'ssh-remote+host');
    assert.strictEqual(uri.path, '/home/user/pinpoint/media/pin-solid.svg');
  });
});
