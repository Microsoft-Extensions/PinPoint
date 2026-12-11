# Troubleshooting

**Purpose:** Symptom-first answers for the failures users actually hit, with the cause and the fix.
**Audience:** User.
**Source of truth:** this document for resolution steps; the linked document for the rule behind each.
**Status:** implemented — the steps below match the shipped behavior. PinPoint is not published to the
Marketplace yet.

**Before anything else:** open **View → Output** and select **PinPoint**. Every refused mutation,
storage repair, and branch fallback is logged there with the affected file. A report that includes
those lines is diagnosable; one without them usually is not.

If the behavior turns out to be intentional, it is in [known limitations](known-limitations.md).

---

## 1. Pins Are in the Wrong Place

### A pin landed on a different line after a big reformat

**Likely cause:** the line's text moved further than the search radius (25 lines by default), so
re-anchoring gave up and the structural delta won.

**Fix:** compare the pin's text preview in its tooltip with the line it now marks. If it is a different
line, remove the pin and re-pin the intended one. If you reformat large blocks often, raise
`pinpoint.searchRadiusLines` ([settings](../reference/settings.md#5-pinpointsearchradiuslines)).

**Why it happens:** [line tracking §5](../architecture/line-tracking.md#5-reconciliation).

### A pin moved to an identical line somewhere else

**Likely cause:** the pinned text appears more than once within the radius. Reconciliation picks the
nearest occurrence to the expected position, and an exact tie resolves to the lower line.

**Fix:** re-pin the intended occurrence. If both copies are inside the radius, no rule can distinguish
them — only you can.

**Why it happens:** [line tracking §5.1](../architecture/line-tracking.md#51-job-1-resolve-candidates).

### A pin stopped following a line after I edited that line

**Not a bug.** A pin is attached to a line, not to text. When you replace the line's content, the pin
stays on that line and its preview is updated. Drift correction deliberately skips lines you edited,
so your own edits never move a pin away from where you are working.

**Why it happens:** [line tracking §5.3](../architecture/line-tracking.md#53-job-3-drift-correction).

### A pin did not follow text pasted into another file

**Not supported.** Cut and paste is followed only within the same document. Cross-file tracking would
require hashing content and searching every open file.

**Fix:** re-pin in the destination file. See [known limitations](known-limitations.md#2-editing).

---

## 2. Pins Disappeared

### The view is empty after switching branches

**Not a bug — the most common report.** Pins belong to the branch they were created on. The view's
title shows the active branch.

**Fix:** switch back to the branch where you pinned. If the pins existed on a branch you have since
renamed, see the next entry.

**Why it happens:** [user guide §7](user-guide.md#7-branch-profiles).

### Pins vanished after checking out an old commit

**Cause:** a detached HEAD uses the single `detached` profile. Pins created while on a branch are not
visible there.

**Fix:** check out the branch to see its pins. Do not pin while detached if you expect the pins to
survive on a branch — they will not transfer.

**Why it happens:** [branch isolation §3.4](../architecture/branch-isolation.md#34-detached-head).

### Pins vanished after renaming a branch

**Cause:** the branch name is the storage key. `git branch -m` produces a new name, so PinPoint starts
a new, empty profile. The old profile is retained but not reachable through the UI.

**Fix:** re-pin on the renamed branch. The old profile stays in workspace storage; it is not shown and
not cleaned up.

**Why it happens:** [known limitations](known-limitations.md#3-branch-detection).

### Pins are missing in one folder of a multi-root workspace

**Cause:** each folder has its own branch and profile. That folder is probably on a different branch,
or is not a Git repository and is therefore using `default`.

**Fix:** expand the folder node in the view and check the branch shown in its description. Pin again
in the correct folder.

**Why it happens:** [ADR-0006](../decisions/0006-branch-keying-in-multi-root.md).

### Pins disappeared after reopening the workspace

**Cause:** either the workspace was reopened at a different path (workspace state is per workspace
path), or the state was repaired on load.

**Fix:** check the `PinPoint` output channel for a line containing `repaired` or `quarantined`. If the
stored document was invalid, the original is kept under `pinpoint.state.backup.<timestamp>` and can be
inspected manually.

**Why it happens:** [data model §7](../architecture/data-model.md#7-validation-on-load).

---

## 3. Pins Turned Amber

### A pin turned amber after I deleted a block

**Not a bug.** The pinned line was removed, so the pin is `orphaned` and is drawn as an amber pin with
a gap through its head. It is kept deliberately, with its last known line.

**Fix:** undo the deletion and it returns to active on its own. Otherwise open it, re-pin the line you
meant, and remove the orphan.

**Why it happens:** [line tracking §3.1](../architecture/line-tracking.md#31-the-covered-predicate).

### Undo did not bring the pin back

**Possible causes:** the undo did not restore the exact text (for example, an auto-formatter ran
during the same operation), or the restored text differs by whitespace inside the line.

**Fix:** re-pin. Recovery matches trimmed text exactly; a one-character difference is a different
line.

**Why it happens:** [line tracking §5.2](../architecture/line-tracking.md#52-job-2-retry-existing-orphans).

### A file shows `missing` but I can see it

**Cause:** the file was deleted while the folder was closed, or moved outside VS Code (for example a
terminal `git mv`) so no rename event reached PinPoint and the pin still points at the old URI.

**Fix:** if it was deleted and then restored at the same path, the pin clears back to `orphaned` and
reconciles to `active` when the file is created again. If it was moved outside VS Code, run
**PinPoint: Refresh Pins** to reconcile, then remove and re-pin if the text no longer matches —
PinPoint cannot infer the new path from a move it never saw. In-editor renames (Explorer, refactor,
drag-and-drop) are rewritten automatically.

**Why it happens:** [branch isolation §6](../architecture/branch-isolation.md#6-interaction-with-pinmanager)
and [data model §6](../architecture/data-model.md#6-folder-lifecycle).

---

## 4. Nothing Appears in the Editor

### No "Pin line" CodeLens

| Check | Fix |
| :--- | :--- |
| `pinpoint.showCodeLens` is `true` | Set it in settings |
| The file is the active editor | Click into the editor; the lens renders only for the active document |
| The cursor is on a line | A lens needs a cursor line |
| Another extension occupies the lens row | Temporarily disable that extension's CodeLens to confirm |

### The gutter pin is hard to see on a light theme

**Known cosmetic limitation.** Gutter icons are static images and do not follow the theme. The icon is
a mid-grey chosen to remain visible on both default themes, but high-contrast and heavily customized
themes can make it faint.

**Fix:** use `pinpoint.decorationStyle: "full"` so the line highlight also marks the pin. The view
remains authoritative regardless of icon contrast.

**Why it happens:** [visual layer §3](../architecture/visual-layer.md#3-gutter-assets).

### Notes do not appear in the editor

**Cause:** `pinpoint.decorationStyle` is `gutter` or `none`, both of which suppress the note suffix.

**Fix:** set it to `full`, or read the note in the pin's tooltip.

---

## 5. Storage and Read-Only

### "PinPoint is read-only because its stored data was written by a newer version"

**Cause:** you downgraded the extension after a newer version had written pins. The newer format may
contain fields this version would delete by writing.

**Fix:** update to the newer version. Existing pins are still displayed and navigation still works;
only changes are refused.

**Why it happens:** [data model §4](../architecture/data-model.md#4-migrations).

### "PinPoint storage is … Remove unused pins to continue"

**Cause:** the profile exceeded the 512 KiB ceiling. The size is reported in the message. New pins and
note edits are refused; existing pins keep working; deleting is still allowed.

**Fix:** remove pins you no longer need, especially in generated or vendored files. If you believe the
total is legitimate, file an issue with the count from the message.

**Why it happens:** [data model §5](../architecture/data-model.md#5-storage-budget).

### Pins set in one window overwrite pins from another

**Cause:** two windows open on the same folder share one workspace state, and the last write wins.

**Fix:** use one window per workspace when actively pinning. This is a documented limitation, not a
merge bug.

---

## 6. Branch Detection

### Every profile says `default` in a repository

| Check | Explanation |
| :--- | :--- |
| Is the folder a Git repository? | A plain folder is expected to use `default` |
| Are you on `vscode.dev`? | Web has no `.git` access; see [known limitations](known-limitations.md#6-platform) |
| Is `.git` readable by your user? | A permissions failure keeps the last known branch and is logged, rather than resetting to `default` |
| Is this a worktree or submodule? | `.git` is a file there; the branch comes from its `gitdir` |

**Fix:** run **PinPoint: Refresh Pins**. If the `PinPoint` output channel reports `no-git` for a folder
that is a repository, include that line in an issue.

**Why it happens:** [branch isolation §3](../architecture/branch-isolation.md#3-resolution-algorithm).

### The profile did not change after `git checkout`

**Cause:** a file watcher event was missed, which happens on some remote and virtual file systems.

**Fix:** click back into the VS Code window (focus triggers a re-resolve), or run **Refresh Pins**. The
switch happens at the next pin operation regardless, at most five seconds stale.

**Why it happens:** [branch isolation §4](../architecture/branch-isolation.md#4-when-the-branch-changes).

---

## 7. Platform

### The extension does not appear or activate on `vscode.dev`

**By design.** PinPoint ships no browser entry because it needs file system access to `.git`. On the
web it would run with every profile stuck at `default`, which is worse than not loading.

**Fix:** use VS Code Desktop, Remote-SSH, Dev Containers, or WSL. See
[known limitations](known-limitations.md#6-platform).

### It works locally but not in a Remote window

**Check:** the extension must run on the workspace side (`extensionKind: workspace`). If an
administrator has forced extension affinity to `ui`, branch resolution sees no files.

**Fix:** remove any `remote.extensionKind` override for PinPoint.

---

## 8. Before Filing an Issue

Include, in this order:

1. Extension version, VS Code version, and OS.
2. Workspace shape: single folder, multi-root, remote, container, WSL, web.
3. Git state: branch name, detached, worktree, submodule, or no repository.
4. The `PinPoint` output-channel lines covering the failure.
5. Steps that reproduce it from a fresh window.

The bug template asks for exactly this. A report missing the first three usually cannot be reproduced.
