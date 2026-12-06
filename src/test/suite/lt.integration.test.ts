import * as assert from 'assert';
import * as vscode from 'vscode';
import {
  LineTracker,
  computeUpdates,
  rangesOverlap,
  toChangeInfo,
  type LineUpdate,
  type PinSource,
} from '../../lineTracker';
import { normalizePreview, type Pin } from '../../pinManager';

/**
 * Integration layer for the LT-* IDs that testing.md marks Integration (LT-00, 04, 06-09):
 * real `TextDocument`s, real change events, real undo.
 */
class Registry implements PinSource {
  readonly applied: LineUpdate[][] = [];
  constructor(public pins: Pin[]) {}

  pinsForDocument(uri: string): readonly Pin[] {
    return this.pins.filter((p) => p.uri === uri);
  }

  applyUpdates(_uri: string, updates: readonly LineUpdate[]): void {
    this.applied.push([...updates]);
    for (const update of updates) {
      const index = this.pins.findIndex((p) => p.id === update.pinId);
      if (index === -1) {
        continue;
      }
      const pin = this.pins[index];
      this.pins[index] = {
        ...pin,
        line: update.line,
        status: update.status ?? pin.status,
        textPreview:
          update.textPreview === undefined ? pin.textPreview : normalizePreview(update.textPreview),
        updatedAt: pin.updatedAt + 1,
      };
    }
  }

  pin(id: string): Pin {
    const found = this.pins.find((p) => p.id === id);
    assert.ok(found, `pin ${id} disappeared`);
    return found;
  }
}

function makePin(uri: string, id: string, line: number, textPreview: string): Pin {
  return {
    id,
    uri,
    relativePath: 'a.ts',
    line,
    column: 0,
    textPreview,
    status: 'active',
    createdAt: 0,
    updatedAt: 0,
  };
}

const silentLogger = { info() {}, warn() {}, error() {} };

function makeTracker(registry: Registry): LineTracker {
  return new LineTracker({
    pinManager: registry,
    config: { showCodeLens: true, decorationStyle: 'full', debounceMs: 75, searchRadiusLines: 25 },
    logger: silentLogger,
    radiusFor: () => 25,
  });
}

const numbered = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => `line ${i}`);

async function openDoc(lines: readonly string[]): Promise<vscode.TextEditor> {
  const doc = await vscode.workspace.openTextDocument({
    content: lines.join('\n'),
    language: 'plaintext',
  });
  return vscode.window.showTextDocument(doc, { preview: false });
}

function nextChange(uri: string, timeoutMs = 5000): Promise<vscode.TextDocumentChangeEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      sub.dispose();
      reject(new Error(`no change event for ${uri}`));
    }, timeoutMs);
    const sub = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.toString() !== uri) {
        return;
      }
      clearTimeout(timer);
      sub.dispose();
      resolve(event);
    });
  });
}

async function editAndCapture(
  editor: vscode.TextEditor,
  mutate: (builder: vscode.TextEditorEdit) => void,
): Promise<vscode.TextDocumentChangeEvent> {
  const pending = nextChange(editor.document.uri.toString());
  const applied = await editor.edit(mutate);
  assert.ok(applied, 'editor.edit applied');
  return pending;
}

const flat = (text: string): string => text.replace(/\r\n/g, '\n');

/** Applies pre-batch ranges to the pre-batch text, exactly as A1 claims VS Code does. */
function applyPreBatch(
  text: string,
  changes: readonly vscode.TextDocumentContentChangeEvent[],
): string {
  const offset = (s: string, line: number, character: number): number => {
    let index = 0;
    for (let l = 0; l < line; l++) {
      const next = s.indexOf('\n', index);
      index = next === -1 ? s.length : next + 1;
    }
    return index + character;
  };
  const sorted = [...changes].sort((a, b) => b.range.start.line - a.range.start.line);
  let result = text;
  for (const change of sorted) {
    const from = offset(result, change.range.start.line, change.range.start.character);
    const to = offset(result, change.range.end.line, change.range.end.character);
    result = result.slice(0, from) + change.text + result.slice(to);
  }
  return result;
}

suite('LT integration', () => {
  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('LT-00: a three-change event uses pre-batch, non-overlapping ranges', async () => {
    const editor = await openDoc(numbered(20));
    const uri = editor.document.uri.toString();
    const before = flat(editor.document.getText());
    const registry = new Registry([]);
    const tracker = makeTracker(registry);
    try {
      const event = await editAndCapture(editor, (builder) => {
        builder.insert(new vscode.Position(2, 0), 'new a\nnew b\n');
        builder.replace(new vscode.Range(8, 0, 9, 0), 'replaced 8\n');
        builder.delete(new vscode.Range(14, 0, 15, 0));
      });

      assert.strictEqual(event.contentChanges.length, 3, 'one event carries all three changes');
      const infos = event.contentChanges.map(toChangeInfo);
      assert.strictEqual(rangesOverlap(infos), false, 'A1: ranges are disjoint');

      // A1: applying the delivered ranges to the pre-batch text reproduces the document.
      assert.strictEqual(applyPreBatch(before, event.contentChanges), flat(editor.document.getText()));

      // Mapping against hand-computed post-batch positions.
      const updates = computeUpdates(
        [makePin(uri, 'p1', 5, 'line 5'), makePin(uri, 'p2', 12, 'line 12')],
        infos,
      );
      const after = flat(editor.document.getText()).split('\n');
      assert.strictEqual(after[updates[0].line], 'line 5');
      assert.strictEqual(after[updates[1].line], 'line 12');
    } finally {
      tracker.dispose();
    }
  });

  test('LT-04: undo of a deleted pinned line restores the pin', async () => {
    const lines = numbered(48);
    lines[41] = 'the pinned line';
    const editor = await openDoc(lines);
    const uri = editor.document.uri.toString();
    const registry = new Registry([makePin(uri, 'p', 41, 'the pinned line')]);
    const tracker = makeTracker(registry);
    try {
      const deleted = await editAndCapture(editor, (b) => b.delete(new vscode.Range(41, 0, 42, 0)));
      tracker.handle(deleted);
      assert.strictEqual(registry.pin('p').status, 'orphaned');

      const pending = nextChange(uri);
      await vscode.commands.executeCommand('undo');
      tracker.handle(await pending);

      assert.strictEqual(registry.pin('p').status, 'active');
      assert.strictEqual(registry.pin('p').line, 41);
    } finally {
      tracker.dispose();
    }
  });

  test('LT-06: cut a pinned line and paste it lower re-anchors the pin', async () => {
    const lines = numbered(30);
    lines[5] = 'the pinned line';
    const editor = await openDoc(lines);
    const uri = editor.document.uri.toString();
    const registry = new Registry([makePin(uri, 'p', 5, 'the pinned line')]);
    const tracker = makeTracker(registry);
    try {
      tracker.handle(await editAndCapture(editor, (b) => b.delete(new vscode.Range(5, 0, 6, 0))));
      tracker.handle(
        await editAndCapture(editor, (b) => b.insert(new vscode.Position(13, 0), 'the pinned line\n')),
      );

      const expected = flat(editor.document.getText()).split('\n').indexOf('the pinned line');
      assert.strictEqual(registry.pin('p').status, 'active');
      assert.strictEqual(registry.pin('p').line, expected);
    } finally {
      tracker.dispose();
    }
  });

  test('LT-07: a formatter re-wrap moves the pin with its text', async () => {
    const lines = [
      'function f() {',
      '  a();',
      '  const target = 1;',
      '  b();',
      '  c();',
      '}',
    ];
    const editor = await openDoc(lines);
    const uri = editor.document.uri.toString();
    const registry = new Registry([makePin(uri, 'p', 2, 'const target = 1;')]);
    const tracker = makeTracker(registry);
    try {
      const wrapped = [
        'function f() {',
        '  a();',
        '  // a comment the formatter added',
        '  // and another',
        '  // and a third',
        '  const target = 1;',
        '  b();',
        '  c();',
        '}',
      ].join('\n');
      tracker.handle(
        await editAndCapture(editor, (b) =>
          b.replace(new vscode.Range(0, 0, 6, 1), wrapped),
        ),
      );

      const expected = flat(editor.document.getText())
        .split('\n')
        .findIndex((line) => line.trim() === 'const target = 1;');
      assert.strictEqual(registry.pin('p').status, 'active');
      assert.strictEqual(registry.pin('p').line, expected);
    } finally {
      tracker.dispose();
    }
  });

  test('LT-08: appending to the pinned line keeps it and refreshes the preview', async () => {
    const editor = await openDoc(numbered(10));
    const uri = editor.document.uri.toString();
    const registry = new Registry([makePin(uri, 'p', 3, 'line 3')]);
    const tracker = makeTracker(registry);
    try {
      const length = editor.document.lineAt(3).range.end.character;
      tracker.handle(
        await editAndCapture(editor, (b) => b.insert(new vscode.Position(3, length), ' // note')),
      );

      assert.strictEqual(registry.pin('p').line, 3);
      assert.strictEqual(registry.pin('p').status, 'active');
      assert.strictEqual(registry.pin('p').textPreview, 'line 3 // note');
    } finally {
      tracker.dispose();
    }
  });

  test('LT-09: replacing the pinned line keeps the pin and refreshes the preview', async () => {
    const editor = await openDoc(numbered(10));
    const uri = editor.document.uri.toString();
    const registry = new Registry([makePin(uri, 'p', 3, 'line 3')]);
    const tracker = makeTracker(registry);
    try {
      tracker.handle(
        await editAndCapture(editor, (b) =>
          b.replace(new vscode.Range(3, 0, 3, 6), 'completely different'),
        ),
      );

      assert.strictEqual(registry.pin('p').line, 3);
      assert.strictEqual(registry.pin('p').status, 'active');
      assert.strictEqual(registry.pin('p').textPreview, 'completely different');
    } finally {
      tracker.dispose();
    }
  });
});

suite('branch-switch window rule (§6)', () => {
  test('content changes are dropped while a HEAD change is pending', async () => {
    const editor = await openDoc(numbered(10));
    const uri = editor.document.uri.toString();
    const registry = new Registry([makePin(uri, 'p', 5, 'line 5')]);
    let pending = true;
    const tracker = new LineTracker({
      pinManager: registry,
      config: { showCodeLens: true, decorationStyle: 'full', debounceMs: 75, searchRadiusLines: 25 },
      logger: silentLogger,
      radiusFor: () => 25,
      isBranchPending: () => pending,
    });
    try {
      await editAndCapture(editor, (builder) => builder.insert(new vscode.Position(0, 0), 'x\ny\nz\n'));
      assert.strictEqual(registry.applied.length, 0, 'a checkout reload must not shift the outgoing pins');
      assert.strictEqual(registry.pin('p').line, 5);

      pending = false;
      await editAndCapture(editor, (builder) => builder.insert(new vscode.Position(0, 0), 'w\n'));
      // The next real edit applies, and drift correction re-anchors to the real
      // "line 5" (now at index 9 after the skipped reload and the one-line insert).
      const last = registry.applied[registry.applied.length - 1];
      assert.strictEqual(last[0].line, 9);
    } finally {
      tracker.dispose();
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    }
  });

  test('reconcileDocument re-anchors the incoming branch against the live text', async () => {
    const editor = await openDoc(numbered(20));
    const uri = editor.document.uri.toString();
    const registry = new Registry([makePin(uri, 'p', 3, 'line 9')]);
    const tracker = makeTracker(registry);
    try {
      const applied = tracker.reconcileDocument(uri, {
        lineCount: editor.document.lineCount,
        lineText: (line) => editor.document.lineAt(line).text,
      });
      assert.strictEqual(applied, true);
      assert.strictEqual(registry.pin('p').line, 9);
      assert.strictEqual(registry.pin('p').status, 'active');
    } finally {
      tracker.dispose();
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    }
  });
});
