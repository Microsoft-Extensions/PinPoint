# Line Tracking

**Purpose:** Define exactly how a pin's line number changes when a document is edited, when a pin
becomes `orphaned`, and how it is recovered.
**Audience:** Contributor.
**Source of truth:** this document for behavior; `src/lineTracker.ts` for the implementation.
**Status:** implemented - `src/lineTracker.ts` is the source of truth. The `LT-*` matrix runs in
`src/test/unit/lineTracker.test.ts`, `src/test/suite/ltGuards.test.ts` and
`src/test/suite/lt.integration.test.ts`.

This is the most failure-prone part of PinPoint. A pin that drifts is worse than no pin, because the
user trusts it. Every rule below is written to be testable, and every rule has a test ID in §11.

---

## 1. Scope

**Handled**

| Situation | Handled by |
| :--- | :--- |
| Insertions, deletions, replacements in an open document | Position mapping (§3) |
| Multi-line edits and multi-change batches | Change-set mapping (§3.4) |
| Undo and redo | Same mapping; reconciliation restores status (§6) |
| Format-on-save, auto-indent, snippet expansion | Mapping + drift correction (§5.3) |
| Cut and paste within the same document | Deletion marks covered, reconciliation re-anchors (§5) |
| Files renamed | `PinManager` (rename handler), not this module |

**Not handled — by design**

| Situation | Why | Where documented |
| :--- | :--- | :--- |
| Edits to files that are not open | Detecting them requires watching and reading every file; unbounded work | [Known limitations](../guides/known-limitations.md) |
| Cut in file A, paste in file B | Following content across files needs content hashing and a cross-file index | [Known limitations](../guides/known-limitations.md) |
| `git checkout` / branch switch | Positions are not remapped; the profile is swapped | [Branch isolation](branch-isolation.md) |
| Reverting a file on disk outside the editor | Same as "not open": no event is received | [Known limitations](../guides/known-limitations.md) |

---

## 2. The Change Model

`vscode.workspace.onDidChangeTextDocument` delivers one event per transaction:

```typescript
interface TextDocumentChangeEvent {
  document: TextDocument;
  contentChanges: readonly TextDocumentContentChangeEvent[];
  reason?: TextDocumentChangeReason; // Undo | Redo | undefined
}

interface TextDocumentContentChangeEvent {
  range: Range;          // the span that was replaced
  rangeLength: number;   // UTF-16 length of the replaced text; not used
  text: string;          // the replacement text
}
```

For a single change, three derived numbers matter:

```
removedLines = change.range.end.line - change.range.start.line
insertedLines = count of '\n' in change.text
delta          = insertedLines - removedLines
```

`\r\n` never appears: VS Code normalizes to `\n` in `TextDocument`. Count only `'\n'`.

### 2.1 Contract assumption A1

**All ranges in one event refer to the document state before the batch, and the array is ordered from
the bottom of the document upwards.** This is what makes multi-change events tractable: each range can
be compared directly against a pin's pre-batch line.

A1 is an assumption, not a guarantee PinPoint may silently rely on. The implementation:

1. Sorts changes ascending by `(start.line, start.character)` before analysis, so it does not depend
   on the delivered order.
2. Asserts the sorted ranges do not overlap. If they do, A1 is violated: log to the `PinPoint` output
   channel and fall back to the slow path (§9.2) for that batch rather than producing wrong positions.
3. Is covered by **LT-00**, which constructs a three-change event and verifies the assumption against
   the observed document text. If VS Code ever changes the contract, LT-00 fails before users do.

---

## 3. Position Mapping

Notation: a pin sits at line `L` (0-indexed) in the pre-batch document. A change replaces the span
from `(sl, sc)` to `(el, ec)`.

### 3.1 The `covered` predicate

A pin is **covered** only when the removed span deletes the pinned line's terminating newline:

```
covered(L) =
     (sl <  L  && L <  el)                     // strictly inside a multi-line span
  || (sl == L  && sc == 0 && el > sl)          // span starts at the line start and continues past it
```

`covered` is deliberately **not** "the range overlaps the line". Two cases make the naive overlap
test wrong, and both are regression-tested:

- **Deleting a line by pressing Backspace at the start of the next line** produces the range
  `(L-1, len) → (L, 0)`. The pinned line `L` is *inside* the numeric range but its content is
  untouched; it merely merges with the previous line. Orphaning it would be wrong (**LT-03**).
- **Selecting a line's text and replacing it** produces `(L, 0) → (L, len)`. The line survives with
  new content. The pin stays active on that line (**LT-09**).

### 3.2 Mapping table

| Pin position | New line | Covered | Reasoning |
| :--- | :--- | :--- | :--- |
| `L < sl` | `L` | no | Entirely above the change. |
| `L == sl`, `sc > 0` | `L` | no | The line's prefix survives; the edit starts mid-line. |
| `L == sl`, `sc == 0`, `el > sl` | `sl + insertedLines` | **yes** | Whole line plus its newline removed. Estimate where its content would be, then reconcile. |
| `sl < L < el` | `sl + insertedLines` | **yes** | Interior line of a removed block. |
| `L == el`, `el > sl` | `L + delta` | no | Only the line's leading text was inside the span; its tail survives. `L + delta == sl + insertedLines`. |
| `L > el` | `L + delta` | no | Entirely below the change; shifts by the net line delta. |
| `sl == el == L` | `L` | no | Intra-line edit. The line index cannot change, even if the text is split or joined. |

Two consequences worth stating:

- An intra-line edit never orphans a pin, even if it empties the line. The pin is still on that line;
  the user is editing around it.
- A change that replaces a line's content wholesale leaves the pin active at the same line. Its
  `textPreview` is refreshed (§5.4), not invalidated.

### 3.3 Worked examples

| # | Document before | Change | Pin | Result |
| :--- | :--- | :--- | :--- | :--- |
| 1 | pin on line 42 | insert 10 lines at line 10 | 42 | **52**, active |
| 2 | pin on line 41 | delete range `(41,0)→(42,0)` | 41 | covered → candidate at **41**; text is gone |
| 3 | pin on line 41 | delete range `(40,9)→(41,0)` | 41 | not covered → **40**, active (line merged) |
| 4 | pin on line 7 | type 3 chars at `(6,4)` | 7 | **7**, active, preview refreshed |
| 5 | pin on line 7 | replace `(6,0)→(6,20)` | 7 | **7**, active, preview refreshed |
| 6 | pin on line 7 | replace `(3,0)→(9,0)` with 2 lines | 7 | covered → candidate at **5** |

### 3.4 Batches with multiple changes

Ranges are disjoint (A1). For a pin not covered by any change:

```
newLine = L + Σ (insertedLines - removedLines) for every change whose el < L
```

For a pin covered by a change, its line is mapped by §3.2 for the change that contains it, and the
deltas of changes entirely above it are added:

```
newLine = mapInside(containingChange, L) + Σ (delta) for changes with el < L
```

Changes entirely below the pin (`sl > L`) contribute nothing: their line numbers are above the pin
and do not affect it. Summing over pre-batch coordinates is valid precisely because ranges are
disjoint and expressed against the same document version; applying the changes sequentially and
re-deriving coordinates would require offset correction and is the source of double-shift bugs
(**LT-05**).

---

## 4. From Covered to Orphaned

Being covered does not immediately orphan a pin. It makes it a **candidate**: the pin's line was
removed, but its content may have moved rather than disappeared (cut/paste, re-indent, undo).

```
covered  →  candidate at estimated line
             ├── textPreview found within the search radius  →  active at the found line
             └── not found                                   →  orphaned at the estimated line
```

The estimate is the only useful prior. For a deletion, it is where the replacement text starts; for
an insertion-shaped replacement, it is after the inserted lines. Reconciliation then searches outward
from it.

---

## 5. Reconciliation

Reconciliation runs **once per batch, after mapping**, and only for the affected document. It has
three jobs, in this order.

### 5.1 Job 1: resolve candidates

For every candidate, search lines `[estimate - radius, estimate + radius]` clamped to the document,
comparing `lineText.trim() === pin.textPreview`. A preview that was cut short with `…` (lines over
200 characters, or 100 under the size budget) matches a line that truncates to the same preview
(**LT-14**).

| Rule | Value |
| :--- | :--- |
| Radius | `pinpoint.searchRadiusLines`, default 25 |
| Comparison | Exact string equality after `trim()` on both sides |
| Order | Outward from the estimate, lower line first |
| Selection | First match wins |
| Target occupied by an active pin | The moving pin becomes `orphaned`; it is never deleted and never shares a line (**LT-12**) |
| No match | `orphaned` at the estimate |

Searching outward from the estimate is what makes the duplicate-line case deterministic: the nearest
occurrence wins, and an exact tie resolves to the lower line (**LT-10**).

### 5.2 Job 2: retry existing orphans

Every pin already `orphaned` in this document is retried with the same search. This is the mechanism
that makes undo work: the text returns, the match succeeds, the pin becomes active again (**LT-04**).
It costs nothing when there are no orphans, and the pin count is small.

### 5.3 Job 3: drift correction

An **active** pin whose line was **not** covered or edited, but whose mapped line text no longer
matches `textPreview`, is suspected of having been moved by a formatter or a bulk rewrite. It is
re-anchored with the same search.

| Condition | Action |
| :--- | :--- |
| Text matches at the mapped line | Nothing |
| Text found elsewhere within radius | Move to that line, stay active |
| Text not found | **Stay active at the mapped line.** Do not orphan. |

The last row is the important one. A formatter that legitimately changed the pinned line's content
would otherwise orphan pins on every save. Drift correction may reposition; it never destroys.

**Scope guard:** drift correction is skipped when the pin's line was contained in a change at all.
The user editing the pinned line is not evidence that the pin moved (**LT-08**).

### 5.4 Preview maintenance

When an active pin's line is contained in a change and the pin stays on that line, `textPreview` is
rewritten from the new line text (same normalization: `trim()`, 200-character truncation). Without
this, the preview would drift from reality and every later reconciliation would be searching for text
that no longer exists. The preview is a moving snapshot of the pinned line, not an immutable
creation-time record.

### 5.5 Complexity

| Work | Cost |
| :--- | :--- |
| Mapping | `O(changes + pins)`, with a binary search per pin |
| Candidate search | `O(candidates × radius)` string comparisons |
| Orphan retry | `O(orphans × radius)` |
| Drift correction | `O((pins − edited) × radius)` on every batch |

With 500 pins, a radius of 25, and no edits to pinned lines, drift correction is the dominant cost:
about 25,000 comparisons per keystroke batch, which is single-digit milliseconds in practice. The
performance guard in §9.3 caps it.

---

## 6. Undo and Redo

Undo and redo are ordinary changes: VS Code delivers them through the same event with a `range` and
`text`. Two properties follow, and both are tested rather than assumed.

1. **Structural undo is free.** Mapping is pure arithmetic over the delivered range, so undoing an
   insertion of 10 lines is an insertion of −10 lines. Positions return without special handling.
2. **Status undo comes from reconciliation.** Orphaning is not recorded as "a deletion happened"; it
   is the outcome of a failed search. When undo restores the text, the retry in §5.2 finds it and the
   pin becomes active again.

`event.reason` is therefore **not** used to branch behavior. It is recorded in the debug log only.
Divergent undo handling is how bookmarks break: treating undo as special requires knowing which
snapshot a keystroke is returning to, and VS Code can undo a subset of edits from a mixed batch.

### 6.1 Why snapshots were rejected

The blueprint proposed snapshotting pin state per change batch so undo could restore it. That design
fails for four reasons and is not implemented (DEC-016):

| Problem with snapshots | Consequence |
| :--- | :--- |
| Snapshots are keyed by document version; undo does not return to a version you saved | Restoring the wrong snapshot is worse than not restoring |
| VS Code can undo an arbitrary subset of a batch | No snapshot corresponds to the resulting document |
| Snapshots must be kept per document, per batch, bounded | Either unbounded memory or dropped history |
| Snapshots duplicate state that the document itself already encodes | Two sources of truth for a pin's position |

Reconciliation derives recovery from the current text, which is always available and always correct
about what the text currently says.

---

## 7. Ordering, Idempotency, and Failure

| Concern | Rule |
| :--- | :--- |
| Duplicate delivery | `lastProcessedVersion: Map<uri, number>`; a batch whose `document.version` is `<=` the stored value is ignored (**LT-13**). The entry is dropped when the document opens or closes, because a reopened document restarts its version (**LT-15**). |
| Change ordering | Sort ascending before analysis; never trust delivery order. |
| Re-entrancy | Mapping and reconciliation are synchronous and read the document's line text through `doc.lineAt(n).text`; they never await. |
| Exception during a batch | Log with URI, version, and change count; abandon the batch; keep the last known pin state. The next batch starts from the real document text, and reconciliation repairs positions. |
| Document closed with orphans | Status is persisted; retry resumes when the document next opens and changes. |
| Very large documents | See §9.3. |

One `PinManager.applyUpdates()` call is made per document batch, carrying the complete set of updates.
`PinManager` writes once and emits one event, so subscribers never observe a half-applied batch.

---

## 8. Invariants

These hold after every batch. Each is asserted in tests and, in development builds, by a runtime check
in `PinManager`.

| ID | Invariant |
| :--- | :--- |
| I1 | Every pin's `line` is an integer `>= 0`. |
| I2 | At most one `active` pin exists per `(uri, line)` within a branch bucket. |
| I3 | An intra-line edit never changes a pin's status. |
| I4 | Undoing a covered deletion restores the pin to `active` at its original line. |
| I5 | Re-delivering the same batch (same `document.version`) changes nothing. |
| I6 | The result of a batch does not depend on the order in which `contentChanges` were delivered. |
| I7 | A pin's `id` never changes, and no `id` is reused. |

---

## 9. Algorithm

### 9.1 Fast path

```
onDidChangeTextDocument(event):
  doc = event.document
  if event.contentChanges is empty: return
  if isBranchPending(doc.uri): record the version and return    # §6 switch window
  if (lastProcessedVersion[doc.uri] ?? -1) >= doc.version: return
  lastProcessedVersion[doc.uri] = doc.version

  changes = event.contentChanges
              .map(c => ({ sl, sc, el, ec,
                           insertedLines: countNewlines(c.text),
                           removedLines: c.range.end.line - c.range.start.line }))
              .sort(by sl, then sc)

  if rangesOverlap(changes): return slowPath(doc, event)

  pins = pinManager.pinsForDocument(doc.uri)
  if pins is empty: return

  aboveDelta(L) = sum(c.insertedLines - c.removedLines for c in changes where c.el < L)

  updates = []
  for pin in pins:
    containing = changes.find(c => c.sl <= pin.line && pin.line <= c.el)
    if containing:
      (line, covered) = mapInside(containing, pin.line)
    else:
      line = pin.line + aboveDelta(pin.line)
      covered = false
    updates.push({ pinId: pin.id, line: max(0, line), covered,
                   contained: containing != null,
                   merged: ... })        # the change ended on this pin's line

  updates = reconcile(pins, updates, source, {
    radius: radiusFor(doc.uri),
    disableDrift: lineCount > 50000 || pins.length > 5000,
    driftLimit: 200,
    changedLines: touchedLines(changes, lineCount),
  })                                 # §5.1–5.4; pure over a TextSource
  pinManager.applyUpdates(doc.uri, updates)
```

`mapInside` is §3.2 transcribed directly; it is the only function with case analysis, and it is the
only function that needs exhaustive tests. `reconcile` reads the document through a `TextSource`
(`lineCount` plus `lineText(line)`), so it never materialises the text and is unit-tested without an
editor.

### 9.2 Slow path

Only entered if A1 is violated (overlapping ranges). It does not attempt arithmetic:

1. Re-read the document text.
2. For every pin in the document, search the whole document for `textPreview`, using the same
   nearest-first rule.
3. Pins whose text is found become active at the found line; the rest become `orphaned`.
4. Log that the fallback was used. If it is entered more than once per session the message says so,
   because it is a bug report rather than normal operation.

### 9.3 Performance guard

| Condition | Behavior |
| :--- | :--- |
| Document has more than 50,000 lines | Mapping runs; **drift correction is skipped** (candidates and orphan retries still run). |
| More than 200 pins in one document | Drift correction is limited to pins on lines an edit could have touched. |
| More than 5,000 pins in one profile | Drift correction is disabled; candidates and existing orphans are still reconciled, and the situation is logged once. |

These caps trade a rare missed re-anchor for a bounded keystroke cost. They are initial values and
must be re-measured against real documents.

---

## 10. Interaction With the Rest of the System

| Question | Answer |
| :--- | :--- |
| Does this module write pins? | No. It produces `LineUpdate[]`; `PinManager` applies them and persists. |
| Does it read files from disk? | No. Only the open `TextDocument` passed by the event. |
| Does it know about branches? | No. `PinManager` supplies the pins for the document's folder and active branch. |
| Does it redraw decorations? | No. It emits updates; `DecorationController` renders after its debounce. |
| What does it do when the same pin is covered twice in one batch? | Impossible under A1 (disjoint ranges), and the overlap check catches it. |

---

## 11. Test Matrix

Implementation of these tests is Phase 1 of the [roadmap](../roadmap/implementation-plan.md); the
harness and naming convention are in [`development/testing.md`](../development/testing.md).

| ID | Scenario | Expected |
| :--- | :--- | :--- |
| **LT-00** | One event carrying three changes; assert ranges are pre-batch and non-overlapping | Assumption A1 holds; mapping matches hand-computed lines |
| **LT-01** | Insert 10 lines above a pin on line 42 | Pin on 52, `active` |
| **LT-02** | Delete the whole pinned line, range `(41,0)→(42,0)` | `orphaned` at 41; text is gone |
| **LT-03** | Delete from end of line 40 to start of 41 (merge); pins on 40 and 41 | 40 stays active on 40; 41 becomes 40 if its text survived, else orphaned |
| **LT-04** | Undo LT-02 | Pin `active` again at 41 |
| **LT-05** | Two changes in one event: insert above, delete below | Exactly one deterministic result; no double shift |
| **LT-06** | Cut a pinned line and paste it 8 lines lower in the same file | `active` at the pasted line |
| **LT-07** | Formatter re-wraps a block, pin's text moves 3 lines down | `active` at the new line via drift correction |
| **LT-08** | Append characters to the pinned line | Same line, `active`, `textPreview` refreshed |
| **LT-09** | Select the pinned line's text and replace it | Same line, `active`, `textPreview` refreshed |
| **LT-10** | Two identical lines within the radius | Nearest to the estimate wins; tie resolves to the lower line |
| **LT-11** | Move pinned text beyond the search radius | `orphaned`, not silently relocated |
| **LT-12** | Re-anchor target already holds an active pin | Moving pin becomes `orphaned`; neither is deleted |
| **LT-13** | Deliver the same batch twice | Second delivery is a no-op |
| **LT-14** | Move or reload a pinned line longer than 200 characters | Re-anchored like a short line |
| **LT-15** | Close a document, reopen it, then edit | The first edit after reopening is applied |

---

## 12. Blueprint Edge Cases to Mechanism

Every row of the original edge-case matrix now maps to a concrete mechanism and a test.

| Blueprint case | Mechanism | Tests |
| :--- | :--- | :--- |
| 1. Multi-line insertion above a pin | Net delta summed over changes above (§3.4) | LT-01, LT-05 |
| 2. Deletion of the pinned line | `covered` predicate + reconciliation (§3.1, §5.1) | LT-02, LT-03 |
| 3. Undo / redo | Arithmetic is symmetric; status restored by retry (§6) | LT-04 |
| 4. Cut / paste / drag-and-drop | Candidate at the deletion, matched at the paste (§5.1) | LT-06, LT-11 |
| 5. External edits and formatting | Drift correction for non-contained pins (§5.3) | LT-07 |
| 6. File rename / move | Not this module: `workspace.onDidRenameFiles` in `PinManager` | `FS-*` tests |
| 7. File deletion | Not this module: `onDidDeleteFiles` in `PinManager` | `FS-*` tests |
| 8. Non-Git workspace | Not this module: branch fallback | `BR-01` |
| 9. Clickability on a line | Not this module: CodeLens and gutter hint | `UI-01` |
| 10. Multi-root and performance | Per-folder profiles (DEC-005); guards in §9.3 | LT-05, TV-01 |
