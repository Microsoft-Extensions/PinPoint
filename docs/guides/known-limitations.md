# Known Limitations

**Purpose:** Document the boundaries of PinPoint so expected behavior is not filed as a bug, and so
the workarounds are discoverable.
**Audience:** User and contributor.
**Source of truth:** this document for user-visible limits; the linked architecture document for the
mechanism.
**Status:** the limits below match the implemented behavior as of Phase 4. P4-08 still requires
reproducing each row against a packaged build before release
([roadmap P4-08](../roadmap/implementation-plan.md#5-phase-4-branch-isolation-and-file-system-resilience)).

Every row below is a **decision**, not an oversight. Where a limit could be removed, the cost is named.

---

## 1. Reading This List

| Column | Meaning |
| :--- | :--- |
| **What you see** | The symptom, in the user's words |
| **Why** | The mechanism, with a link |
| **Workaround** | The least-bad thing to do today. "None" means accept it |

If a row's **Why** links to a decision record, do not open an issue asking for the behavior to change
without addressing the reasoning there.

---

## 2. Editing

| Limitation | What you see | Why | Workaround |
| :--- | :--- | :--- | :--- |
| Files not open in an editor are not tracked | A pin in a closed file keeps its old line number after the file changes on disk | Tracking them requires watching and reading every file, unbounded work ([line tracking §1](../architecture/line-tracking.md#1-scope)) | Open the file once; the pin re-anchors on the next edit |
| Cut in one file, paste in another | The pin stays orphaned in the source file | Following content across files needs hashing and a cross-file index ([line tracking §1](../architecture/line-tracking.md#1-scope)) | Re-pin in the destination |
| Duplicate lines inside the search radius | A pin can land on the wrong copy of identical text | Selection is nearest-first, ties resolve lower ([line tracking §5.1](../architecture/line-tracking.md#51-job-1-resolve-candidates)) | Re-pin, or narrow `searchRadiusLines` |
| Very long lines share their first 200 characters | Two long lines can be confused for one another | `textPreview` is truncated for storage ([data model §1.1](../architecture/data-model.md#11-field-rules)) | None |
| Drift correction is limited in large files and profiles | A formatter move can leave a pin behind. Drift correction is off above 50,000 lines or 5,000 pins in the profile, and above 200 pins in a file it checks only the lines an edit touched. Once the store passes 128 KiB, new previews keep 100 characters instead of 200 | A per-keystroke scan of a huge file is worse than a rare miss ([line tracking §9.3](../architecture/line-tracking.md#93-performance-guard)) | Re-pin |
| Undo restores position, not a historical snapshot | After an undo, a pin returns if its **text** returns | Recovery is text matching, not state replay ([line tracking §6](../architecture/line-tracking.md#6-undo-and-redo)) | Re-pin if the restored text differs |
| Orphaned pins keep stale line numbers | An orphan can point past the end of a shortened file | The position is a memory, not a claim ([line tracking §3.1](../architecture/line-tracking.md#31-the-covered-predicate)) | The editor clamps to the last line; re-pin |

---

## 3. Branch Detection

| Limitation | What you see | Why | Workaround |
| :--- | :--- | :--- | :--- |
| Detached HEAD uses one `detached` profile | Pins from two different commits mix | A profile per SHA churns and strands profiles ([DEC-019](../architecture/branch-isolation.md#34-detached-head)) | Check out a branch to use branch-scoped pins |
| `git branch -m` looks like a new branch | The view is empty after a rename; old pins are unreachable | The branch name is the storage key ([branch isolation §3.3](../architecture/branch-isolation.md#33-name-validation)) | Re-pin; the old profile is retained in storage, not deleted |
| Submodules are usually detached | A submodule folder uses `detached` | Git checks submodules out detached by default ([branch isolation §3.5](../architecture/branch-isolation.md#35-git-as-a-file-worktrees-and-submodules)) | Pin from a branch checkout inside the submodule |
| Watcher events can be missed on remote/virtual file systems | The profile updates on focus or after 5 s instead of immediately | Dot-directory watching is not guaranteed everywhere ([branch isolation §4](../architecture/branch-isolation.md#4-when-the-branch-changes)) | Click into the window; or run **Refresh Pins** |
| An unreadable `.git` or `HEAD` keeps the last known branch | Pins do not jump to `default`; the profile stays where it was, and the problem is logged | A transient read error must not look like data loss, so it is never cached as a fallback ([branch isolation §5](../architecture/branch-isolation.md#5-failure-classification)) | Fix permissions; use **Refresh Pins** to re-resolve |
| Two folders on the same branch name have separate pins | Pins from `api/` do not appear under `web/` | Profiles are per folder ([ADR-0006](../decisions/0006-branch-keying-in-multi-root.md)) | None; this is the intended isolation |

---

## 4. Storage

| Limitation | What you see | Why | Workaround |
| :--- | :--- | :--- | :--- |
| 512 KiB ceiling | New pins are refused with a size message | Workspace state is written whole and is not meant for bulk data ([data model §5](../architecture/data-model.md#5-storage-budget)) | Remove unused pins; avoid pinning generated files |
| 128 KiB warning | A one-time warning per session, in the `PinPoint` output channel | Same | Prune |
| No sync between machines | Pins do not follow you to another computer | `workspaceState` is local ([ADR-0002](../decisions/0002-workspacestate-over-globalstate.md)) | None |
| No sync between windows | Two windows on one folder can overwrite each other | Last flush wins; there is no lock ([data model §5.2](../architecture/data-model.md#52-concurrent-windows)) | Use one window per workspace when pinning |
| Pins are bound to the workspace path | Reopening the folder at a new path shows no pins | State is keyed by the workspace, not by repository identity ([data model §6](../architecture/data-model.md#6-folder-lifecycle)) | Open the original path |
| Removed folders keep their pins | Storage grows with folders you no longer open | Retained deliberately to avoid data loss ([DEC-014](../architecture/data-model.md#6-folder-lifecycle)) | None; no pruning command exists |
| A newer schema makes PinPoint read-only | Editing is refused after a downgrade | Writing would delete fields this version does not know ([data model §4](../architecture/data-model.md#4-migrations)) | Update the extension |
| Invalid stored data is quarantined | Pins reset to empty after corruption | The original is backed up, not overwritten ([data model §7](../architecture/data-model.md#7-validation-on-load)) | Inspect `pinpoint.state.backup.<timestamp>` manually |

---

## 5. Editor UI

| Limitation | What you see | Why | Workaround |
| :--- | :--- | :--- | :--- |
| Gutter icons do not follow the theme | The pin is faint on some custom themes | Gutter icons are images, not themeable colours ([visual layer §3](../architecture/visual-layer.md#3-gutter-assets)) | Use `decorationStyle: "full"` for the line highlight |
| Only the active line gets a CodeLens | No per-pin buttons in the editor | Lenses on every pin reflow code and duplicate the gutter ([DEC-018](../architecture/visual-layer.md#52-why-only-the-active-line)) | Use the view or the gutter hover hint |
| Notes need `full` decorations | The italic note is missing with `gutter` or `none` | Note rendering is part of the full style ([settings §3](../reference/settings.md#3-pinpointdecorationstyle)) | Read it in the tooltip |
| The tree does not follow the cursor | Selecting a pinned line does not select it in the view | Bidirectional selection fights the user's own navigation ([tree view §9](../architecture/treeview.md#9-navigation-and-reveal)) | Click the pin in the view |
| The view badge counts one profile | The number changes when you switch branches | The badge shows the active branch's pins ([tree view §7](../architecture/treeview.md#7-view-badge-and-title)) | None |

---

## 6. Platform

| Limitation | What you see | Why | Workaround |
| :--- | :--- | :--- | :--- |
| VS Code for the Web (`vscode.dev`) is unsupported | The extension is not offered | No file system access to `.git`; a browser build would have no branch support ([DEC-022](../reference/contributions.md#1-identity-and-top-level-fields)) | Use Desktop, Remote-SSH, Dev Containers, or WSL |
| Untitled documents cannot be pinned | A warning asks you to save first | There is no URI to store ([commands §2.1](../reference/commands.md#21-preconditions-checked-before-any-mutation)) | Save the file |
| Files outside the workspace cannot be pinned | A warning explains the restriction | Relative paths, folder grouping, and storage all assume a workspace folder ([commands §2.1](../reference/commands.md#21-preconditions-checked-before-any-mutation)) | Add the folder to the workspace |
| A `.git` file can point outside the workspace | Nothing visible; the branch may look surprising | Worktrees legitimately live elsewhere; reads are bounded to a `HEAD` file ([branch isolation §9](../architecture/branch-isolation.md#9-security-scope)) | None |

---

## 7. Not Implemented

These are gaps in the current scope, not architectural limits. Each would be a feature request, and
each has a reason it was left out of v1.

| Missing | Why it is out of scope |
| :--- | :--- |
| Tags | Stored and preserved but no UI; the data model reserves the field ([data model §1.1](../architecture/data-model.md#11-field-rules)) |
| Export / import pins | Needed for sharing and for recovery from a lost workspace; deferred |
| Filtering the **Pins** view | **PinPoint: Jump to Pin** already searches pins by path, line text and note; a filter box in the tree would need its own UX |
| Pinning a range of lines | Pins are single-line by design; a range pin is a different data model |
| Pinning a symbol rather than a line | Symbol identity survives reformatting better but breaks on rename; deferred |
| Moving a pin between branches | Requires an explicit transfer UI and a conflict story |
| Dragging pins to reorder | Order is by file and line; there is no manual order to drag |
| Cross-file cut/paste following | Requires content hashing and a global index ([§2](#2-editing)) |
| A pruning command for removed folders | Deliberately absent until retention semantics are decided ([DEC-014](../architecture/data-model.md#6-folder-lifecycle)) |

---

## 8. Not Limitations

Things that look broken but are working as designed, so they are not listed above:

| Behavior | Why it is correct |
| :--- | :--- |
| Empty view after switching branches | Profiles are per branch ([user guide §7](user-guide.md#7-branch-profiles)) |
| A pin does not move when you edit its own line | The pin marks a line; you are editing that line |
| An amber pin is not deleted | Orphaned pins are recoverable records |
| No notification after pinning | The gutter icon is the confirmation |
| `default` profile in a plain folder | Non-Git folders need a bucket |

---

## 9. Reporting a Limitation

If you find a limitation that is **not** on this page, it is either a bug or an undocumented
constraint. Report it with the environment details in [SUPPORT.md](../../SUPPORT.md). If it turns out
to be intentional, it belongs here — and the fix is a documentation change, not a code change.
