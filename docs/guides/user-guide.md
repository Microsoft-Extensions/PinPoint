# User Guide

**Purpose:** How to use PinPoint day to day: pinning, finding pins again, notes, branch profiles, and
what happens when the code around a pin changes.
**Audience:** User.
**Source of truth:** this document for workflow; [commands](../reference/commands.md) for exact
behavior.
**Status:** implemented — this guide describes the shipped behavior. PinPoint is not published to the
Marketplace yet, so install it from source for now.

---

## 1. What PinPoint Does

PinPoint marks a line so you can come back to it. The mark follows the line when code above it is
inserted, deleted, pasted, or reformatted — so a pin you set on line 42 does not silently end up
pointing at an unrelated function after a merge.

Pins are kept in **profiles per Git branch**. Switching branches switches profiles, without any Git
extension installed.

There is no account, no sync, and no network access. Pins live in the workspace you are in.

---

## 2. Pin a Line

Four ways, all equivalent:

| Method | How |
| :--- | :--- |
| Keybinding | Put the cursor on the line, press `Ctrl+Alt+P` (`Cmd+Alt+P` on macOS) |
| CodeLens | Click **Pin line** above the cursor line |
| Gutter hover | Hover the cursor line's gutter icon and click **Pin this line** in the tooltip |
| Command palette | **PinPoint: Toggle Pin** |

The line gets a filled pin in the gutter and a subtle background highlight. If the file is open, that
is all the confirmation you get — PinPoint does not show notifications for successful actions.

Pinning the same line again removes the pin, which is why the command is *toggle*. A line can hold
only one pin at a time.

---

## 3. Find a Pin

| Method | What it does |
| :--- | :--- |
| **PinPoint** view in the activity bar | Lists every pin in the current branch profile, grouped by file |
| Clicking a pin in the view | Opens the file and centers the line |
| **PinPoint: Jump to Pin** from the palette | Opens a picker of all pins in the profile |
| The number badge on the view icon | Count of pins in the active profile |
| The overview ruler mark | A thin mark in the scrollbar at the pin's line |

The view is the only place that shows pins in files you do not have open. That makes it the reliable
way to answer "what did I leave here?"

---

## 4. Remove a Pin

| Where | How |
| :--- | :--- |
| In the editor | Run **Toggle Pin** on the line, or click **Unpin line** in the CodeLens |
| In the view | Hover a pin and click the trash action, or use its context menu |
| Closed file | Use the view — removing a pin never requires opening the file |

Gutter icons are decorations, so they cannot be clicked. The hover tooltip on the cursor line offers
**Pin this line**; removing a pin is the toggle or the view's trash action.

---

## 5. Notes

A note is free text attached to a pin, up to 2000 characters. It appears at the end of the pinned
line in italics and in the pin's tooltip.

**To add or edit:** select the pin in the view (or put the cursor on a pinned line) and run
**PinPoint: Set Note**, or use the pin's context menu in the view. An empty note removes it.

Notes are plain text. Markdown is not rendered, which is deliberate: a note is a reminder to yourself,
not a document.

---

## 6. What Happens When You Edit

| You do this | The pin |
| :--- | :--- |
| Insert or delete lines **above** the pin | Moves by the same number of lines |
| Type within the pinned line | Stays on the line; the note and highlight stay |
| Select the whole line and replace it | Stays on the line, now pointing at the new content |
| Delete the pinned line | Becomes **orphaned**: the pin is kept, drawn as a cut, amber pin, and its last known line is recorded |
| Undo the deletion | Returns to **active** at its original line |
| Cut a block and paste it nearby | Follows the text if it is within the search radius (25 lines by default) |
| Let a formatter rewrap code | Follows its text within the search radius |
| Rename or move the file inside VS Code | Pins move with the file |
| Delete the file | The pins become **missing-file** and remain in the view; a restored file brings them back |

Two things to internalize:

- **Orphaned is not deleted.** A cut, amber pin is a record with a line number you can still open. If the
  text comes back — an undo, a reverted merge — the pin re-activates by itself.
- **PinPoint follows text only within a radius.** Pasting a pinned line 200 lines away leaves the pin
  orphaned rather than guessing. See [`pinpoint.searchRadiusLines`](../reference/settings.md#5-pinpointsearchradiuslines)
  if you routinely move blocks further than that.

---

## 7. Branch Profiles

Every pin belongs to the branch that was checked out when you created it.

| Situation | Which profile you see |
| :--- | :--- |
| On `feature/auth` | `feature/auth` |
| On `main` | `main` — a different set of pins |
| In a folder that is not a Git repository | `default` |
| Detached HEAD (checked out a commit) | `detached`, shared by all detached commits |
| Inside a worktree | That worktree's branch |
| Inside a submodule | Usually `detached` |

**Switching branches replaces the visible pins.** If you pin five things on a feature branch and then
switch to `main`, the view is empty on `main`. That is the feature working, not data loss: switch back
and the pins return. The view's title shows the active branch so the blank state is explainable.

Pins do **not** merge across branches. Fixing a bug on `main` does not reveal the pins you left on the
feature branch, which is the point: the two branches have different lines of interest.

PinPoint reads `.git/HEAD` itself, so this works with or without the built-in Git extension. The
profile follows a `git checkout` automatically; if a file-system watcher event is ever missed, clicking
into the window or running **PinPoint: Refresh Pins** re-detects the branch.

---

## 8. Multiple Folders

In a workspace with several folders, the view adds a folder level:

```
api  (feature/auth)
  src/auth.ts
    Line 43  Verify token expiration edge case
web  (main)
  src/app.ts
    Line 12  Check the retry loop
```

Each folder resolves its own branch. Two folders can be on different branches at the same time, and a
plain folder coexists with a repository. There is no cross-folder merging: a pin belongs to the folder
it was created in.

The folder level disappears entirely when the workspace has a single folder.

---

## 9. Recovering Pins

| Status | How to tell | What to do |
| :--- | :--- | :--- |
| `active` | Solid pin, highlighted line | Nothing |
| `orphaned` | Cut amber pin, no highlight, "orphaned" in the tooltip | Open it, then pin the line you actually meant, and remove the orphan. Or undo the change that removed the line and it recovers itself |
| `missing-file` | Warning icon, `missing` description | Restore or rename the file back, or remove the pin from the view. A file restored at the same path returns to `orphaned` and reconciles to `active` on its own |

Orphaned pins keep their **last known line number**. That number may be past the end of a shortened
file; clicking still opens the file, clamped to the last line.

The view never deletes a pin because its file or line disappeared. Only you remove pins.

---

## 10. A Quieter Editor

Two settings control how much PinPoint draws:

| Want | Setting |
| :--- | :--- |
| No extra row above the cursor line | `pinpoint.showCodeLens: false` |
| Only gutter icons, no highlights or notes | `pinpoint.decorationStyle: "gutter"` |
| No editor decorations at all | `pinpoint.decorationStyle: "none"` |

With decorations off, pins still track and the view still works. See
[settings](../reference/settings.md) for every key.

---

## 11. Keyboard Workflow

| Action | Keys |
| :--- | :--- |
| Pin / unpin the current line | `Ctrl+Alt+P` / `Cmd+Alt+P` |
| Jump to a pin | Command palette → **PinPoint: Jump to Pin** |
| Note the current line's pin | Palette → **PinPoint: Set Note** |
| Focus the pin list | Command palette → **View: Show PinPoint** |

No default keybinding is assigned to jump or note. Bind them yourself in **Keyboard Shortcuts** if you
use them often; PinPoint stays out of the way of existing chords.

---

## 12. Where Pins Are Kept

Pins are stored in the workspace's own VS Code state, on your machine:

- **Not synced** between machines or windows.
- **Not** in a file in your repository, so nothing appears in `git status`.
- Contains the **absolute path** of each pinned file and the **first 200 characters** of each pinned
  line, plus your notes.

That last point matters: pinning a line that contains a secret stores that secret locally in plain
text. Pins are also included in anything that copies VS Code workspace storage.

See [SECURITY.md](../../SECURITY.md) for the full statement.

---

## 13. When Something Looks Wrong

Start with [troubleshooting](troubleshooting.md). If the behavior is documented as intentional, it is
in [known limitations](known-limitations.md) — branch switching and unopened files account for most
"my pins vanished" reports.

The `PinPoint` output channel (**View → Output → PinPoint**) records every repair, fallback, and
refused mutation. It is the first thing to check before filing an issue.
