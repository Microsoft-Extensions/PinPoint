# Implementation Plan

**Purpose:** The engineering roadmap for the extension itself: what is built, in what order, what
proves it works, and when a phase is finished.
**Audience:** Contributor.
**Source of truth:** this document for sequencing and status; the linked specification for every
behavior.
**Status:** Phase 1 **Done** (tasks; its window/CI gate items are still open); Phases 2, 3 and 4
**Code-complete (gate open)**; release **Not started**. The Phase 1 engine (`PinManager`,
persistence, `LineTracker`, `ConfigStore`, `togglePin`/`jumpTo`) exists and its tests run. Phase 2 has
its bundled artwork, decoration controller, active-line hint, render scheduler, CodeLens provider,
live settings, theme guard and render instrumentation. Phase 3 has the `pinpointExplorer` view,
`PinTreeDataProvider`, tree commands, badge, branch description, welcome states and `TV-01`–`TV-09`.
Phase 4 has the `GitBranchResolver` (`.git/HEAD` through `workspace.fs`, worktrees/submodules,
detached HEAD, debounced watchers with focus/staleness fallbacks), branch switching, the
`git checkout` switch-window rule, rename/delete resilience, multi-root folder handling, and
`BR-01`–`BR-10` plus `FS-01`–`FS-02`. The suite currently runs 152 test cases across 19 files.
Remaining gate items are the manual themed-window check, the strict 200-pin measurement, the phase
demos, and the three-OS CI run.

The plan for writing the documentation is separate:
[documentation suite plan](../PinPoint%20Documentation%20Suite%20Plan.md).

This roadmap owns task IDs, per-task tests, and status. The phase boundaries, entry and exit gates, and
demo scripts for executing it are in the
[build plan](../PinPoint%20Implementation%20Plan.md).

---

## 1. Reading This Plan

| Column | Meaning |
| :--- | :--- |
| **ID** | Stable task identifier, used in branch names and PR titles (`p1-05-line-tracker`) |
| **Task** | The smallest unit that can be reviewed and merged on its own |
| **Spec** | The document that defines correct behavior. If the spec is wrong, fix the spec in the same PR |
| **Proves it** | The test IDs that must pass. Test definitions live in [`development/testing.md`](../development/testing.md) once written; line-tracking IDs are already defined in [line-tracking §11](../architecture/line-tracking.md#11-test-matrix) |

**Status values:** `Not started` · `In progress` · `Blocked` · `Done`.

**Rules**

1. A task is done when its tests pass **and** the doc it references matches the code.
2. Status changes are edited here in the same PR that changes the status.
3. No task may introduce a runtime dependency. Dev-only tooling is permitted
   ([ADR-0001](../decisions/0001-zero-external-dependencies.md)).

---

## 2. Phase 1 — Core Engine, Line Tracking, Persistence

**Goal:** A pin can be created, moved correctly by edits, and survives a window reload. No visuals.

| ID | Task | Spec | Proves it | Status |
| :--- | :--- | :--- | :--- | :--- |
| P1-01 | Scaffold `package.json` and `tsconfig.json`: TypeScript strict, `engines.vscode`, empty `dependencies`, activation events | [contributions](../reference/contributions.md) | Build passes; `npm ls --omit=dev` is empty | Done |
| P1-02 | Output channel `PinPoint` and a shared `guard()` wrapper that logs and swallows handler exceptions | [overview §5](../architecture/overview.md#5-failure-containment) | Injected throw inside a handler does not propagate | Done |
| P1-03 | `PinManager`: in-memory registry, CRUD, branch buckets, `onDidChangePins`, id generation | [data model §1–3](../architecture/data-model.md#1-the-pin-entity) | I1, I2, I7 | Done |
| P1-04 | Persistence: single `pinpoint.state` key, decode/validate/migrate, debounced flush, flush on deactivate | [data model §2, §4, §5](../architecture/data-model.md#2-persisted-state) | Round-trip, corrupt-blob quarantine, newer-major read-only | Done |
| P1-05 | `LineTracker` position mapping: `covered` predicate and the §3.2 table | [line tracking §3](../architecture/line-tracking.md#3-position-mapping) | LT-00, LT-01, LT-02, LT-03, LT-05, LT-09 | Done |
| P1-06 | Reconciliation: candidate resolution, orphan retry, drift correction, preview maintenance | [line tracking §5](../architecture/line-tracking.md#5-reconciliation) | LT-04, LT-06, LT-07, LT-08, LT-10, LT-11, LT-12 | Done |
| P1-07 | Commands `pinpoint.togglePin` and `pinpoint.jumpTo` (palette-only, no UI yet) | [commands](../reference/commands.md) | Manual: pin, edit above, jump lands on the right line | Done |
| P1-08 | Idempotency guard on `document.version`; single `applyUpdates` call per batch | [line tracking §7](../architecture/line-tracking.md#7-ordering-idempotency-and-failure) | LT-13 | Done |
| P1-09 | Unit harness with `@vscode/test-electron`; first LT tests running in CI | [testing](../development/testing.md) | CI green | Done |

**Exit criteria**

- Every `LT-*` test passes, including the A1 contract test.
- Killing the extension host mid-edit loses at most 500 ms of pin state.
- A reload restores every pin at the position the user last saw.

**Gate status:** `npm run lint`, `npm run compile`, `npm test` (the whole suite, now 152 tests, all
`LT-*` included) and `node scripts/check-docs.mjs` pass, and `npm ls --omit=dev` is empty. The 500 ms
kill test, the reload check and the three-OS CI run are manual/CI steps and are not yet recorded here.

---

## 3. Phase 2 — Visual Layer, Gutter, CodeLens

**Goal:** Pins are visible and clickable. The editor does not stutter.

| ID | Task | Spec | Proves it | Status |
| :--- | :--- | :--- | :--- | :--- |
| P2-01 | Author `media/pin-solid.svg`, `pin-outline.svg`, `pin-orphaned.svg`, `activity-pin.svg` to the asset rules | [visual layer §3](../architecture/visual-layer.md#3-gutter-assets) | Distinguishable at 16 px, light and dark | Done |
| P2-02 | `DecorationController`: five types, per-status ranges, note suffix, `ClosedClosed` ranges | [visual layer §2](../architecture/visual-layer.md#2-decoration-types) | UI-03, UI-04 | Done |
| P2-03 | Active-line hint with clickable `hoverMessage` command link | [visual layer §4](../architecture/visual-layer.md#4-active-line-hint) | Manual: hover → pin | Done |
| P2-04 | `PinCodeLensProvider`: one lens, title toggles, horizontal-movement guard | [visual layer §5](../architecture/visual-layer.md#5-codelens) | UI-01, UI-02, UI-06 | Done |
| P2-05 | `RenderScheduler`: decoration and CodeLens lanes, coalescing per URI | [visual layer §6](../architecture/visual-layer.md#6-redraw-scheduler) | UI-08 | Done |
| P2-06 | `pinpoint.decorationStyle` and `pinpoint.showCodeLens` settings, live re-render | [settings](../reference/settings.md) | UI-05, UI-06 | Done |
| P2-07 | Theme pass: no literal colours outside assets; high-contrast check | [visual layer §8](../architecture/visual-layer.md#8-theme-and-contrast) | UI-07 | In progress |
| P2-08 | Performance instrumentation: p95 budgets logged to the output channel | [visual layer §9](../architecture/visual-layer.md#9-performance-budget) | 200 pins < 8 ms p95 | Done |

**Exit criteria**

- A 200-pin file renders within budget on a mid-range machine.
- Rapid typing produces no visible flicker and no lens row jumping.
- Every decoration survives a theme switch without unreadable contrast.

**Gate status:** `npm run lint`, `npm run compile`, `npm test` (whole suite, including UI-01–UI-06,
UI-08 and UI-09) and `node scripts/check-docs.mjs` pass. Open: UI-07 real-window theme pass, the
strict 200-pin p95 measurement on reference hardware, the phase demo and the three-OS CI run.

---

## 4. Phase 3 — Sidebar Tree

**Goal:** Every pin is discoverable, including in closed files and on other files in the profile.

| ID | Task | Spec | Proves it | Status |
| :--- | :--- | :--- | :--- | :--- |
| P3-01 | View container and view contributions, activity-bar icon | [tree view §1](../architecture/treeview.md#1-registration) | View appears | Done |
| P3-02 | `PinTreeDataProvider`: folder/file/pin nodes, `getParent`, identity keys | [tree view §2–3](../architecture/treeview.md#2-node-model) | TV-01, TV-02 | Done |
| P3-03 | Status rendering: three silhouettes, warning icon, distinct wording | [tree view §4](../architecture/treeview.md#4-status-representation) | TV-03, TV-04 | Done |
| P3-04 | Grouping, sorting, numeric collation | [tree view §5](../architecture/treeview.md#5-grouping-and-sorting) | TV-01 | Done |
| P3-05 | Granular refresh per file node, coalesced on the tree lane | [tree view §6](../architecture/treeview.md#6-refresh-strategy) | TV-05 | Done |
| P3-06 | `pinpoint.jumpTo` reveal path, `pinpoint.removePin`, menus | [tree view §8–9](../architecture/treeview.md#8-commands-and-menus) | TV-06 | Done |
| P3-07 | Badge and `view.description` | [tree view §7](../architecture/treeview.md#7-view-badge-and-title) | TV-07 | Done |
| P3-08 | Empty and read-only welcome states | [tree view §10](../architecture/treeview.md#10-empty-states) | Manual | Done |
| P3-09 | `pinpoint.setNote`: input box, 2000-character validation, empty clears, cursor-line fallback | [commands §4](../reference/commands.md#4-pinpointsetnote) | Manual + note round-trip | Done |

**Exit criteria**

- A pin in a closed file is visible, clickable, and removable without opening the file.
- Typing does not collapse the tree or reset expansion state.
- Tooltips escape user notes.

**Gate status:** `npm run lint`, `npm run compile`, `npm test` (whole suite, including TV-01–TV-09)
and `node scripts/check-docs.mjs` pass. Open: the phase demo (closed-file remove, note round-trip,
escaped tooltip), a real-window expansion/selection check, and the three-OS CI run.

---

## 5. Phase 4: Branch Isolation and File System Resilience

**Goal:** Profiles follow the branch without the Git extension, and files moving or disappearing does
not corrupt pins.

| ID | Task | Spec | Proves it | Status |
| :--- | :--- | :--- | :--- | :--- |
| P4-01 | `resolveBranch()` via `workspace.fs`, directory and `gitdir:` file forms | [branch isolation §3](../architecture/branch-isolation.md#3-resolution-algorithm) | BR-01, BR-04, BR-05, BR-06, BR-07 | Done |
| P4-02 | Name validation, detached HEAD bucket | [branch isolation §3.3–3.4](../architecture/branch-isolation.md#33-name-validation) | BR-03, BR-09 | Done |
| P4-03 | HEAD watchers, debounce, focus and staleness fallbacks, cache, single-event contract | [branch isolation §4](../architecture/branch-isolation.md#4-when-the-branch-changes) | BR-02, BR-08, BR-10 | Done |
| P4-04 | `PinManager` branch switch → bulk change, no empty bucket created; switch-window suppression of `git checkout` reloads | [branch isolation §6](../architecture/branch-isolation.md#6-interaction-with-pinmanager) | BR-10 | Done |
| P4-05 | `workspace.onDidRenameFiles`: rewrite `uri` and `relativePath` across buckets (file, directory, case-only) | [data model §1.1](../architecture/data-model.md#11-field-rules) | FS-01 | Done |
| P4-06 | `workspace.onDidDeleteFiles`: set `missing-file`, retain the record; restore reconciles back | [tree view §4](../architecture/treeview.md#4-status-representation) | FS-02 | Done |
| P4-07 | Multi-root: per-folder watchers, folder add/remove disposal, retained buckets | [data model §6](../architecture/data-model.md#6-folder-lifecycle) | TV-01, BR-10 | Done |
| P4-08 | Verify and publish the known-limitations list against the shipped build | [known limitations](../guides/known-limitations.md) | Each row reproduced or corrected | In progress |

**Exit criteria**

- Switching branches swaps profiles within 500 ms and never shows the wrong branch's pins.
- Renaming a file keeps its pins; deleting one keeps the record.
- A non-Git folder and a Git folder coexist in one window without interference.

**Gate status:** `npm run lint`, `npm run compile`, `npm test` (whole suite, including `BR-01`–`BR-10`
and `FS-01`–`FS-02`) and `node scripts/check-docs.mjs` pass. Open: the phase demo, the three-OS CI run,
one remote-target run, and P4-08 (verifying the known-limitations rows against a packaged build).

---

## 6. Corrections Carried In

These were found in the original blueprint and are implemented as part of the phases above, not as a
later cleanup. Each is listed so it cannot be quietly dropped.

| ID | Correction | Task | Status |
| :--- | :--- | :--- | :--- |
| C1 | Orphan detection must test removed-span coverage, not range overlap. A change ending at `(L, 0)` does not delete line `L` | P1-05 | Done |
| C2 | Read `.git/HEAD` through `vscode.workspace.fs`, not `fs/promises`; handle `.git` as a file | P4-01 | Done |
| C3 | Branch keying is per folder, not one global active branch | P1-03, P4-04 | Done |
| C4 | Detached HEAD resolves to `detached`, not `detached-<sha7>` | P4-02 | Done |
| C5 | `column` and `tags` are reserved, not implemented; no UI promises them | P1-03 | Done |
| C6 | Replace per-batch state snapshots with reconciliation from document text | P1-06 | Done |
| C7 | Watch `.git/HEAD` but do not trust it; add focus and staleness fallbacks | P4-03 | Done |

---

## 7. Definition of Done

A task is complete when all of the following hold:

- [ ] Its tests pass, and the IDs are named in the PR.
- [ ] The referenced specification matches the implementation. A behavior change updates its document
      in the same PR.
- [ ] `CHANGELOG.md` has an `Unreleased` entry for user-visible changes.
- [ ] No runtime dependency was added; `dependencies` remains `{}`.
- [ ] The `PinPoint` output channel shows no new warnings during the task's manual test.
- [ ] For UI work: checked in a light theme, a dark theme, and high contrast.

---

## 8. Risks

| Risk | Likelihood | Impact | Mitigation |
| :--- | :--- | :--- | :--- |
| VS Code's `contentChanges` contract differs from assumption A1 | Low | High — every position wrong | LT-00 fails first; slow path exists |
| `workspaceState` size or write latency becomes a problem | Low | Medium | Budget in [data model §5](../architecture/data-model.md#5-storage-budget); measure before 1.0 |
| File watchers unreliable on remote/virtual file systems | Medium | Medium | Focus and staleness fallbacks; documented limitation |
| Decoration cost on very large files | Medium | Medium | Per-render budget, viewport-only rendering if measured |
| Multi-root branch resolution adds startup latency | Medium | Low | Resolve folders in parallel; pins are usable before the tree renders |
| Hidden dot-directory access differs across platforms | Medium | Medium | `BR-*` matrix runs on Windows, macOS, Linux, and one remote target |

---

## 9. Relationship to the Documentation Phases

| Work | Where it is planned |
| :--- | :--- |
| Writing this documentation set | [Documentation suite plan](../PinPoint%20Documentation%20Suite%20Plan.md) |
| Test definitions and the harness | [testing](../development/testing.md) (documentation Phase 6) |
| Publishing to the Marketplace | [release](../development/release.md) (documentation Phase 6) |

Implementation may begin before the documentation suite is finished. Where a needed document is still
a stub, the specification in this plan's linked architecture document is authoritative.
