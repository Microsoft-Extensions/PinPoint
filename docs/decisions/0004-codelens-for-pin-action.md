# ADR 0004: CodeLens for the Pin Action

**Purpose:** Records why the click-to-pin affordance is a CodeLens.
**Status:** Accepted — 2026-11-28
**Audience:** Contributor.
**Source of truth:** this ADR for the choice; [`visual-layer.md`](../architecture/visual-layer.md#5-codelens)
for the provider contract and refresh rules.

---

## Context

The extension needed a **clickable** way to pin the current line without a keybinding and without
installing anything else. A pin is a small, frequent action; hunting the command palette for it defeats
the purpose.

The VS Code surfaces that can host an action on a line:

| Surface | Clickable | Persistent | Per-line | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Gutter icon (decoration) | **No** | Yes | Yes | Decorations are rendered, never interactive |
| Gutter `hoverMessage` | Yes (command link) | Only on hover | Yes | Must be discovered |
| CodeLens | Yes | Yes | Yes | Occupies a row above the code |
| Hover provider | Yes | Only while hovering | Yes | Hover delay; disappears on any movement |
| Editor title / menu | Yes | Yes | **No** | Acts on the cursor line but is far from it |
| Webview overlay | Yes | Yes | Yes | Heavy; fights the editor; breaks accessibility |
| Status bar item | Yes | Yes | **No** | Global, not per-line |

The constraint that eliminates the obvious answer: **VS Code offers no click event on a gutter
decoration.** A gutter icon can carry a hover message with a command link, but nothing makes the icon
itself clickable.

## Decision

Register a `CodeLensProvider` for `*` that returns **exactly one lens**, above the active cursor line,
with the title `$(pin) Pin line` or `$(pinned) Unpin line`, invoking `pinpoint.togglePin` with the
document URI and line. Add a gutter hint decoration with a command-link `hoverMessage` as a secondary
affordance.

The lens is not rendered above pinned lines (DEC-018).

## Consequences

**Gained**

- **Discoverable.** A new user sees the action without reading documentation.
- **Per-line and persistent**, unlike a hover.
- **No extra extension** and no webview, so it works with screen readers and keyboard navigation.
- **One lens, constant cost.** Refresh work does not scale with pin count.

**Cost**

- **A visual row above the cursor line.** Code below shifts down by one row while the lens is visible.
  Users who dislike this can disable it (`pinpoint.showCodeLens`).
- **Invalidation churn.** `onDidChangeTextEditorSelection` fires on every cursor move, including
  horizontal movement. Firing `onDidChangeCodeLenses` per character makes the editor visibly relayout,
  so a per-document `lastLensLine` guard is required.
- **One lens only.** Pinned lines carry a gutter icon and a hover instead of their own action; removing
  a pin on a distant line requires the tree or a cursor move.
- **Lens ordering is not fully controllable** relative to other extensions' lenses on the same line.

## Alternatives rejected

**Clickable gutter icon.** Not possible. This is the design users ask for first and the API does not
provide; shipping a decoration and pretending it is a button would be worse than an honest lens.

**A `HoverProvider` as the primary affordance.** Rejected: requires a deliberate hover, disappears on
the first movement, and cannot show the current state persistently. It remains as a secondary path
through the decoration's `hoverMessage`, which costs nothing extra.

**A lens on every pinned line.** Proposed in the original blueprint and rejected in DEC-018: twenty
pins would insert twenty rows, reflowing half a screen, and duplicate three existing affordances.

**A status bar item ("Pin line").** Cheap, but disconnected from the line it acts on; with the cursor
somewhere else the button's effect is invisible until you notice the wrong line changed.

**A webview overlay.** Gives pixel control and click handling, at the cost of theming, accessibility,
scroll sync, and a second rendering model to maintain.

## Notes

The `isTrusted` flag on the hint's `MarkdownString` is required for command links. Its safety argument is
in [visual layer §4](../architecture/visual-layer.md#4-active-line-hint): the only embedded command is
PinPoint's own, with a URI and an integer as arguments.
