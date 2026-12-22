# Visual Layer

**Purpose:** Define the decorations, gutter assets, active-line hint, and CodeLens that make pins
visible, and the budget that keeps them from slowing the editor.
**Audience:** Contributor.
**Source of truth:** this document for visual behavior; `src/decorationController.ts` and
`src/pinCodeLensProvider.ts`.
**Status:** implemented — the decoration types, gutter assets, active-line hint, redraw scheduler,
CodeLens, live settings, theme guard and performance instrumentation exist
(`src/decorationController.ts`, `src/pinCodeLensProvider.ts`, `src/renderScheduler.ts`,
`src/renderMetrics.ts`). The source has no literal colours outside the allowed asset fill; the
real-window light/dark/high-contrast pass (`UI-07`) is still pending.

This layer is the only part of PinPoint the user sees while typing. Everything here is subject to two
constraints that outrank aesthetics:

1. **The editor must not stutter.** Decorations are recomputed on every edit batch; a redraw that costs
   more than a frame is a defect.
2. **A pin's state must be readable without colour.** Gutter icons differ in shape, the tree says the
   status in words, and the note is text. Colour is redundant reinforcement.

---

## 1. Responsibilities

| Owns | Does not own |
| :--- | :--- |
| Creating and disposing decoration types | Deciding where a pin is (that is [line tracking](line-tracking.md)) |
| Computing which ranges to decorate in visible editors | Storing pins (`PinManager`) |
| The active-line gutter hint and its hover | Reading Git state |
| The CodeLens provider contract | The sidebar (`PinTreeDataProvider`) |
| The redraw scheduler and its budgets | The icon artwork (static assets) |

Inputs consumed:

| Input | Source |
| :--- | :--- |
| Pin snapshots for a document | `PinManager.onDidChangePins` |
| Visible editors | `window.visibleTextEditors`, `onDidChangeVisibleTextEditors` |
| Active editor and selection | `window.activeTextEditor`, `onDidChangeTextEditorSelection` |
| Configuration | `pinpoint.decorationStyle`, `pinpoint.debounceMs`, `pinpoint.showCodeLens` |

---

## 2. Decoration Types

Five types are created once in the `DecorationController` constructor and held for the extension's
lifetime. Creating a decoration type per render is a leak: VS Code caches them, and the disposables
accumulate.

| ID (constant) | Purpose | `createTextEditorDecorationType` options |
| :--- | :--- | :--- |
| `gutterActive` | Pin icon on a pinned line's gutter | `{ gutterIconPath: mediaUri('pin-solid.svg'), gutterIconSize: 'contain', rangeBehavior: ClosedClosed }` |
| `gutterOrphaned` | Amber, cut pin icon for `orphaned` / `missing-file` | `{ gutterIconPath: mediaUri('pin-orphaned.svg'), gutterIconSize: 'contain', rangeBehavior: ClosedClosed }` |
| `lineHighlight` | Subtle whole-line background for active pins | `{ isWholeLine: true, backgroundColor: new ThemeColor('editor.selectionHighlightBackground'), overviewRulerColor: new ThemeColor('editor.findMatchHighlightBackground'), overviewRulerLane: OverviewRulerLane.Center, rangeBehavior: ClosedClosed }` |
| `noteSuffix` | End-of-line note text | `{ rangeBehavior: ClosedClosed, after: { margin: '0 0 0 1em', fontStyle: 'italic', color: new ThemeColor('editorCodeLens.foreground') } }` |
| `activeHint` | Hollow pin on the cursor line + clickable hover | `{ gutterIconPath: mediaUri('pin-outline.svg'), gutterIconSize: 'contain', rangeBehavior: ClosedClosed }` |

```typescript
const mediaUri = (file: string) =>
  vscode.Uri.joinPath(context.extensionUri, 'media', file);
```

`context.extensionUri`, not `Uri.file(context.asAbsolutePath(...))`: the latter produces a `file:`
URI that cannot be resolved on remote and virtual workspaces, where the extension runs on the other
side of a boundary.

`rangeBehavior: ClosedClosed` matters. The default (`OpenOpen`) lets a decoration expand onto lines
typed at its edge, which makes the highlight creep while the user types at a pin's boundary.

### 2.1 What each pin contributes

| Pin status | `gutterActive` | `gutterOrphaned` | `lineHighlight` | `noteSuffix` |
| :--- | :--- | :--- | :--- | :--- |
| `active`, no note | one range | — | one range | — |
| `active`, with note | one range | — | one range | one range, `after.contentText` = `'  ' + note` |
| `orphaned` | — | one range | — | one range, note text only |
| `missing-file` | — | one range in the file's last known location | — | — |

Per-pin variation is expressed through `DecorationOptions.renderOptions`, not by creating new types.
The note text is per-range. `after` content renders at the end of the range, so the range is the empty
range at the end of the line (**UI-10**):

```typescript
const end = document.lineAt(line).range.end;
const options: vscode.DecorationOptions = {
  range: new vscode.Range(end, end),
  renderOptions: pin.note
    ? { after: { contentText: `  ${pin.note}`, fontStyle: 'italic' } }
    : undefined,
  hoverMessage: pinHover(pin),
};
```

Orphaned and `missing-file` pins deliberately get **no line highlight**: an amber, cut icon says "this
pin is stranded"; highlighting the line would claim it still marks live code.

---

## 3. Gutter Assets

| Asset | Size | Shape | Used by |
| :--- | :--- | :--- | :--- |
| `media/pin-solid.svg` | 16×16, `viewBox="0 0 16 16"` | Round-headed pin, filled blue, quarter-arc highlight | `gutterActive` |
| `media/pin-outline.svg` | 16×16 | Hollow pin, 1.5 px stroke, blue | `activeHint` |
| `media/pin-orphaned.svg` | 16×16 | Round-headed pin with a diagonal gap through the head, filled amber | `gutterOrphaned` |
| `media/activity-pin.svg` | 24×24 | Filled pin, `#C5C5C5`, activity-bar proportion | View container icon |

Rules for the artwork:

- **Flat fills only — no gradients, no text, no embedded raster.** A couple of `<path>` / `<circle>`
  elements stacked in one colour is fine; the icon is rasterized at multiple DPI levels and strokes
  below 1 px disappear at 1×.
- **Gutter icons are images and do not inherit editor theme colours; `currentColor` does not
  resolve.** Every icon therefore ships a `-light.svg` variant, wired through the decoration type's
  `light` options and the tree item's `{ light, dark }` icon path. Active pins are blue
  (`#3794FF` dark / `#005FB8` light); orphaned and `missing-file` pins are amber
  (`#CCA700` / `#A26B00`) so they cannot be confused with a live pin.
- **No red.** VS Code draws breakpoints as red dots in the same gutter, so a red round head reads as a
  breakpoint. Blue and amber also stay apart under red-green colour blindness, where red and amber
  look alike.
- **The highlight is a hole, not a painted stroke.** The quarter-arc on the head is cut out with
  `fill-rule="evenodd"` so it shows the gutter background through it on any theme.
- The activity-bar icon stays a single flat `#C5C5C5`: VS Code recolours it and ignores the fill.
- The three pin icons must be distinguishable **by silhouette alone** at 16 px: filled, hollow, and
  cut. A user who cannot distinguish the colours must still see which pins are stranded. The cut is a
  diagonal gap about 1.9 px wide that splits the head in two; anything under about 1.5 px is lost at 1×.

---

## 4. Active-Line Hint

The cursor line shows a hollow pin in the gutter when the line has no pin, and nothing when it does
(the solid icon is already there).

The hint is a decoration, not a `HoverProvider`:

```typescript
const hint: vscode.DecorationOptions = {
  range: activeLineRange,
  hoverMessage: pinCommandLink(line),
};
editor.setDecorations(hintType, [hint]);
```

`pinCommandLink` builds a `MarkdownString` whose link is a command URI carrying the URI and line:

```typescript
const args = encodeURIComponent(JSON.stringify([document.uri.toString(), line]));
const md = new vscode.MarkdownString(
  `[$(pin) Pin this line](command:pinpoint.togglePin?${args})`,
);
md.isTrusted = true;                    // required for command links
md.supportThemeIcons = true;            // required for $(pin)
md.supportHtml = false;
```

`isTrusted = true` is safe here: the only embedding is a command id PinPoint registers itself, and the
arguments are a document URI and an integer line.

The hint is removed when the cursor leaves the line, when the line already holds any pin regardless of
status, when the document is not the active editor, and when `decorationStyle` is `'none'`. It is only
drawn for the active editor's own document (`activeHintOptions` returns `[]` for any other editor), so
a second split view of the same file does not show a second hint.

---

## 5. CodeLens

### 5.1 Contract

| Property | Value |
| :--- | :--- |
| Selector | `'*'` — every language. Pins are language-agnostic. |
| Lenses per document | Exactly one, on the active cursor line, and only when the document is the active editor's document |
| Title, unpinned line | `$(pin) Pin line` |
| Title, pinned line | `$(pinned) Unpin line` |
| Command | `pinpoint.togglePin`, arguments `[uriString, line]` |
| Range | `new Range(line, 0, line, 0)` |
| Setting | Hidden entirely when `pinpoint.showCodeLens` is `false` |

### 5.2 Why only the active line

The blueprint proposed lenses "above the active cursor line and on pinned lines". Only the active line
is implemented (DEC-018):

- A lens above every pinned line inserts a visual row per pin, pushing code apart in a file the user
  has already annotated heavily. Twenty pins would reflow half a screen.
- Pinned lines already carry a gutter icon, a line highlight, and a hover — three affordances that do
  not move code.
- CodeLens invalidation cost scales with lens count; one lens is constant work per cursor move.

### 5.3 Refresh rules

```typescript
class PinCodeLensProvider implements vscode.CodeLensProvider {
  private readonly _onDidChangeCodeLenses = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;

  refresh(): void {
    this._onDidChangeCodeLenses.fire();
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (!enabled || vscode.window.activeTextEditor?.document.uri.toString() !== document.uri.toString()) {
      return [];
    }
    const line = vscode.window.activeTextEditor.selection.active.line;
    return [this.lensFor(document, line)];
  }
}
```

| Trigger | Fire? |
| :--- | :--- |
| Selection moves to a **different line** in the same document | Yes |
| Selection moves within the same line (horizontal cursor movement) | **No** — guarded by a cached `{ line, pinned }` per document |
| Active editor changes | Yes, forced (`refresh(true)`) |
| A pin is created or removed on the active line | Yes |
| Pin state changes elsewhere in the document | No |
| `pinpoint.showCodeLens` changes | Yes, forced, and the provider returns `[]` when disabled |
| Document edits that move the cursor line | Yes, via the selection change that accompanies them |

The horizontal-movement guard matters: `onDidChangeTextEditorSelection` fires on every arrow key
press, and firing lens invalidation per character would make the editor visibly re-layout the lens row
while typing.

---

## 6. Redraw Scheduler

One scheduler owns three lanes so that triggers cannot stampede the editor.

| Lane | Delay | Coalescing key | Work |
| :--- | :--- | :--- | :--- |
| Decorations | `pinpoint.debounceMs` (default 75) | `uri.toString()` | Recompute and apply all decoration types for that editor |
| Tree | 200 ms, fixed | none | `PinTreeDataProvider` dirty set drains (see [tree view](treeview.md)) |
| CodeLens | 0 ms, microtask | none | `PinCodeLensProvider.refresh()` |

`RenderScheduler` (`src/renderScheduler.ts`) exposes `scheduleDecoration(uri, render)`,
`scheduleTree(refresh)`, `scheduleCodeLens(refresh)`, `flushNow()` and `dispose()`. A throwing
callback is logged and dropped; it never propagates into the caller's event handler.

| Trigger | Lanes invalidated |
| :--- | :--- |
| `PinManager.onDidChangePins` (added/removed/moved/status) | decorations for affected URIs, tree, CodeLens if active line affected |
| Bulk change (branch switch) | decorations for all visible editors, tree, CodeLens |
| `onDidChangeTextDocument` | decorations for that URI (after commit), CodeLens if the cursor moved |
| `onDidChangeTextEditorSelection` | decorations for the active editor (active hint), CodeLens |
| `onDidChangeActiveTextEditor` | decorations for previous and new editor, CodeLens |
| `onDidChangeVisibleTextEditors` | decorations for the newly visible editors |
| `onDidChangeConfiguration` | recreate types if `decorationStyle` changed; decorations for all; CodeLens if `showCodeLens` changed |
| `deactivate()` | `flushNow()` runs pending decorations, tree and CodeLens callbacks, then the scheduler disposes without running anything |

**Debounce semantics:** the timer restarts on each trigger for a URI. A burst of 40 keystrokes
produces one redraw, 75 ms after typing stops — not 40 redraws. A redraw always computes from the
current pin snapshot and the current document, never from a queued delta.

### 6.1 Rendering one editor

```
render(editor):
  uri = editor.document.uri.toString()
  pins = pinManager.pinsForDocument(uri)          # active branch, this folder
  plan = buildDecorationPlan(pins, lineCount, config.decorationStyle)   # pure

  for each pin, line = clamp(pin.line, 0, lineCount - 1)
    active     -> gutterActive range + lineHighlight range
    active+note-> noteSuffix range, after.contentText = '  ' + note
    orphaned   -> gutterOrphaned range; note suffix without the indent
    missing    -> gutterOrphaned range, no highlight, no note

  editor.setDecorations(gutterActive, plan.active)
  editor.setDecorations(gutterOrphaned, plan.orphaned)
  editor.setDecorations(lineHighlight, plan.highlights)
  editor.setDecorations(noteSuffix, plan.notes)
  applyActiveHint(editor)                          # §4
```

`buildDecorationPlan`, `activeHintLine`, `pinCommandLink` and `pinHover` are pure exported helpers, so
every row above is unit-tested without an editor. One `MarkdownString` hover is built per pin and
shared by the ranges that pin contributes.

Clamping is defensive: a pin can be `orphaned` at a line beyond the current document length, and
`setDecorations` with an out-of-range position is ignored by VS Code but produces warnings.

---

## 7. Decoration Style Setting

| `pinpoint.decorationStyle` | Gutter icons | Line highlight | Notes | Active hint | CodeLens |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `full` (default) | yes | yes | yes | yes | per `showCodeLens` |
| `gutter` | yes | no | no | yes | per `showCodeLens` |
| `none` | no | no | no | no | per `showCodeLens` |

`none` leaves the tree view and CodeLens fully functional; it exists for users who want pins tracked
without any editor visual noise, and for screenshots.

---

## 8. Theme and Contrast

| Element | Rule |
| :--- | :--- |
| Line background | Always a `ThemeColor`, never a literal `rgba(...)`. A hard-coded tint that reads well on a dark theme is invisible on a light one, and vice versa. |
| Note text | `editorCodeLens.foreground` — muted but guaranteed contrast. |
| Overview ruler | `editor.findMatchHighlightBackground` at `OverviewRulerLane.Center`. |
| Gutter icons | Blue `#3794FF` for active pins and amber `#CCA700` for stranded ones on dark themes; `#005FB8` and `#A26B00` on light themes, via `-light.svg` variants (see §3). |
| Colour as signal | Never the sole carrier of status. Shape (solid/hollow/cut) and tree text carry it too. |

High-contrast themes: decorations inherit the theme's forced colours for background and text;
`isWholeLine` decoration backgrounds are suppressed by the high-contrast themes' own rules. The gutter
icon remains visible because it is an image.

---

## 9. Performance Budget

| Scenario | Budget | Action if exceeded |
| :--- | :--- | :--- |
| Render one editor with ≤ 200 pins | p95 < 8 ms | Profile; if the cost is `lineAt()` calls, cache document line text for the render |
| Render 4 visible editors with ≤ 200 pins each | p95 < 25 ms | Render only editors whose visible ranges contain pins |
| CodeLens refresh | < 1 ms | It is one lens; any larger cost means the provider is doing work it should not |

Measurement: around each `render()`, record `performance.now()` deltas into a ring buffer of 100
samples and log a summary to the `PinPoint` output channel when the p95 exceeds budget. No telemetry;
the numbers stay local.

Implemented in `src/renderMetrics.ts`: `DecorationController.render` records one sample per editor
render, and `RenderMetrics` logs the rolling p95 once per over-budget streak (it re-arms after the
window returns inside budget) so a slow machine cannot flood the channel. CI uses a generous ceiling;
the strict 200-pin budget is measured manually and recorded in the evidence.

**Known scaling risk.** With several thousand pins in one file, per-pin `lineAt()` calls dominate.
The planned mitigation is to decorate only pins inside `editor.visibleRanges`, re-rendering on scroll.
It is not implemented in v1 because the pin counts that trigger it are far beyond the documented
storage budget ([data model §5](data-model.md#5-storage-budget)).

---

## 10. Accessibility

| Requirement | Implementation |
| :--- | :--- |
| Status conveyed without colour | Three distinct silhouettes; status word in tree tooltips and labels |
| Hover text | Every decoration carries a `hoverMessage` describing the pin and its note |
| Keyboard access | `pinpoint.togglePin` and `pinpoint.jumpTo` are commands with keybindings; the tree is keyboard-navigable |
| Screen reader | Tree items read as "Line N, note, pinned/orphaned"; CodeLens has a text title, not an icon alone |
| Motion | No animations; nothing blinks or pulses |

---

## 11. Test Matrix

| ID | Scenario | Expected |
| :--- | :--- | :--- |
| **UI-01** | Move the cursor down one line | One CodeLens follows to the new line; no lens remains above the old one |
| **UI-02** | Move the cursor horizontally within the same line | No CodeLens refresh (guard holds); no flicker |
| **UI-03** | Pin a line | Gutter icon and highlight appear within the debounce window, not immediately per keystroke |
| **UI-04** | Delete a pinned line | Icon switches to `pin-orphaned.svg`; highlight disappears |
| **UI-05** | `decorationStyle: "none"` | No gutter icons, highlight, note, or hint; tree and CodeLens unaffected |
| **UI-06** | `showCodeLens: false` | Provider returns `[]`; no lens row appears |
| **UI-07** | Switch to a light theme | Highlight and note remain legible; gutter icons remain visible |
| **UI-08** | Type 40 characters rapidly | At most one decoration render per debounce window for that document |
| **UI-09** | Worktree opened remotely | `media/*.svg` resolve through `extensionUri`, not `fsPath` |
| **UI-10** | Add a note to a pinned line | The note renders after the line's code, not before it |
