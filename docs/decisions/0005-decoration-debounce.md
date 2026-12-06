# ADR 0005: Decoration Debounce

**Purpose:** Records why decoration redraws are batched behind a delay.
**Status:** Accepted — 2026-11-28
**Audience:** Contributor.
**Source of truth:** this ADR for the choice; [`visual-layer.md`](../architecture/visual-layer.md#6-redraw-scheduler)
for the scheduler contract and [`visual-layer §9`](../architecture/visual-layer.md#9-performance-budget) for
the budgets.

---

## Context

`onDidChangeTextDocument` fires for each edit transaction, which for continuous typing is roughly once
per keystroke. Every event invalidates the decorations for that document, and a render costs one
`setDecorations` call per decoration type plus a `lineAt()` lookup per pin.

The naive implementation renders synchronously in the handler. With 200 pins in a document, that is
about 200 line lookups and five decoration updates per keystroke — work whose only visible effect is
that the gutter icon for a pin somewhere else in the file has not moved yet.

The extension host is single-threaded and shared with every other extension. A slow handler delays
everyone's keystroke handling, not just PinPoint's rendering.

## Decision

Coalesce renders with a **debounce of 75 ms per document URI**, configurable through
`pinpoint.debounceMs` (0–2000). A separate **200 ms** lane coalesces tree refreshes, and CodeLens
refreshes are a microtask.

Specific mechanics:

| Behavior | Value |
| :--- | :--- |
| Delay | 75 ms after the last trigger for that URI |
| Coalescing key | `uri.toString()` — one pending render per document |
| Callback replacement | A later trigger replaces the pending callback rather than queueing another |
| Tree lane | 200 ms, single pending refresh |
| Forced flush | `deactivate()` calls `flushNow()` before disposing |
| Bypass | None. There is no synchronous render path in production code |

A redraw always computes from the **current** pin snapshot and the **current** document, never from a
queued delta, so coalescing cannot lose information.

## Consequences

**Gained**

- **One render per typing burst**, not one per keystroke. A 40-character burst costs one render.
- **Bounded cost independent of typing speed.** Debounce gives the same per-second render count at 20
  or 200 words per minute.
- **The editor stays responsive** during long inserts and format-on-save on large files.
- **Tunable.** `0` for debugging, `500` on a slow machine, default for everyone else.

**Cost**

- **Up to 75 ms of visual lag.** A pin created by a command appears within the debounce window rather
  than instantly. At 75 ms this is below the threshold where users perceive a delay.
- **A timer per document.** One `setTimeout` per URI with a pending render; cleared on dispose.
- **Latent state during teardown.** A pending render must be flushed or dropped deliberately on
  `deactivate`, or the last edit's decorations can be lost. The disposal order handles this
  ([internal API §13](../reference/internal-api.md#13-disposal-order)).
- **Two lanes to reason about.** Decorations at 75 ms and the tree at 200 ms mean the tree can lag the
  editor, which is visible when a pin moves while the view is open.
- **A setting to validate.** Values outside 0–2000 are clamped, because a negative delay throws and an
  unbounded one looks like a hang.

## Alternatives rejected

**Immediate synchronous render.** Simplest, and correct. Rejected on cost: `O(pins)` per keystroke,
multiplied by every visible editor, in a shared single-threaded host. The extension would be
responsible for lag in unrelated extensions.

**`requestAnimationFrame`.** The natural web answer. Rejected because there is no `requestAnimationFrame`
in the Node-based extension host. A 16 ms `setTimeout` is a poor imitation: it renders far more often
than the display needs and still does not align with VS Code's own paint.

**Throttle (leading edge).** Renders immediately, then at most once per interval. Rejected: the first
render of a burst is computed from a document that is about to change again, so the final position is
wrong until the next interval. Debounce renders the settled state, which is the only one worth drawing.

**Render on save only.** Zero cost while typing, but pins would visibly lag reality for the entire
editing session, and unsaved work — the common case — would show stale decorations.

**Adaptive delay based on pin count.** Rejected as premature: two thresholds in one small codebase are
harder to reason about than one user-visible setting. Revisit if measurement shows the fixed 75 ms is
wrong for large documents; the performance guard in
[line tracking §9.3](../architecture/line-tracking.md#93-performance-guard) already bounds the expensive
part.

## Notes

The 75 ms value is a judgment, not a measurement. The instrumentation required to revisit it exists
([visual layer §9](../architecture/visual-layer.md#9-performance-budget)): p95 render time and render
counts are logged to the output channel, so the number can be replaced with data before 1.0 without
changing the scheduler's shape.
