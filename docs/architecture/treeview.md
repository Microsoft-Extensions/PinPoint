# Sidebar Tree View

**Purpose:** Define what the PinPoint sidebar shows, how pins are grouped and sorted, how status is
communicated, and how refresh and navigation behave.
**Audience:** Contributor.
**Source of truth:** this document for behavior; `src/pinTreeDataProvider.ts` and
`src/commands/index.ts` for the implementation.
**Status:** implemented — the `pinpointExplorer` view, tree provider, badge, reveal path,
`setNote`/`removePin`/`revealFile`/`refresh` commands and `TV-01`–`TV-09` exist. Real-window
expansion/selection checks and the phase demo are still gate items.

The tree is the only place a user can see **all** pins at once, including pins whose files are closed.
The gutter can only show pins in open editors, so anything the tree fails to show is effectively lost.

---

## 1. Registration

| Contribution | Value |
| :--- | :--- |
| View container | `id: "pinpoint"`, `title: "PinPoint"`, `icon: "media/activity-pin.svg"` in the activity bar |
| View | `id: "pinpointExplorer"`, `name: "Pins"`, container `pinpoint` |
| Tree view handle | `window.createTreeView("pinpointExplorer", { treeDataProvider, showCollapseAll: true })` |

The handle is kept, not discarded: it is needed for `reveal()`, for `view.badge`, and for
`view.description` (the branch label). Disposing it is part of `deactivate()`.

Manifest fragment (`package.json`):

```json
{
  "contributes": {
    "viewsContainers": {
      "activitybar": [
        { "id": "pinpoint", "title": "PinPoint", "icon": "media/activity-pin.svg" }
      ]
    },
    "views": {
      "pinpoint": [{ "id": "pinpointExplorer", "name": "Pins" }]
    },
    "viewsWelcome": [
      {
        "view": "pinpointExplorer",
        "contents": "No pins in this branch yet.\nPut the cursor on a line and run **PinPoint: Toggle Pin**.\n[Pin the current line](command:pinpoint.togglePin)"
      }
    ]
  }
}
```

---

## 2. Node Model

Three node kinds, built from the pin snapshot. Nodes carry only **identity**: display data is read from
`PinManager` when an item is requested, so a cached node can never show a stale line number.

| Kind | Identity key | Children |
| :--- | :--- | :--- |
| `FolderNode` | folder URI | `FileNode[]` for that folder |
| `FileNode` | file URI | `PinNode[]` for that file |
| `PinNode` | pin id | none |

```typescript
type PinNode =
  | { kind: 'folder'; folderUri: string; name: string }
  | { kind: 'file'; folderUri: string; uri: string }
  | { kind: 'pin'; folderUri: string; pinId: string; fileUri: string };
```

Node objects are cached per identity key because VS Code resolves a granular refresh by object
reference: `onDidChangeTreeData.fire(element)` only repaints an element that is the same object the
provider returned from `getChildren`. Reusing the cached object is what makes per-file refresh work.
A full refresh clears the cache; `TreeItem.id` is stable, so expansion survives the rebuild.

`getParent` is implemented for all three kinds. Without it, `treeView.reveal()` cannot expand the
ancestors of a pin, which is the operation the tree exists to support.

---

## 3. TreeItem Mapping

| Property | `FolderNode` | `FileNode` | `PinNode` |
| :--- | :--- | :--- | :--- |
| `label` | `folder.name` | folder-relative path | `Line ${pin.line + 1}` |
| `description` | active branch name | `${pins.length}` or `missing` | `textPreview` truncated to 60 characters, or `missing` |
| `collapsibleState` | `Collapsed` | `Expanded` when ≤ 20 pins; else `Collapsed` | `None` |
| `iconPath` | `ThemeIcon('folder')` | `ThemeIcon('file')`, or `ThemeIcon('warning', editorWarning.foreground)` when missing | `pin-solid.svg`, `pin-orphaned.svg` by status; `ThemeIcon('warning', ...)` for `missing-file` |
| `resourceUri` | folder URI | file URI | file URI |
| `contextValue` | `pinpoint.folder` | `pinpoint.file` / `pinpoint.file.missing` | `pinpoint.pin.active` / `pinpoint.pin.orphaned` / `pinpoint.pin.missing-file` |
| `command` | — | — | `pinpoint.jumpTo` with the pin |
| `tooltip` | folder path + branch | path + pin count, or "file no longer exists" | Markdown block, §3.1 |
| `accessibilityInformation.label` | `Folder ${name}, branch ${branch}` | `${relativePath}, ${n} pins` | `Line ${line + 1}, ${statusWord}${note ? ', ' + note : ''}` |

Line numbers are shown **1-indexed** in the UI (`pin.line + 1`) and stay 0-indexed in storage. Mixing
these is the most common off-by-one in extensions, so the conversion happens in exactly one place: the
tree item's label.

### 3.1 Pin tooltip

```markdown
**Line 43** — `src/auth.ts`
*feature/user-auth*

Verify token expiration edge case

Pinned 2026-11-20 14:02 · active
```

| Line | Source | Omitted when |
| :--- | :--- | :--- |
| `Line N — path` | `pin.line + 1`, `relativePath` | never |
| branch | `pin.branch` | absent |
| note | `pin.note` as plain text | no note |
| footer | `createdAt` formatted in local time, status word | never |

The note is inserted as text, not as Markdown parsed content. Even though the tooltip is a
`MarkdownString`, user text is escaped so a note containing `[x](command:...)` cannot create a
clickable command.

---

## 4. Status Representation

| Status | Icon | Description text | Tooltip footer | Grouped under |
| :--- | :--- | :--- | :--- | :--- |
| `active` | solid pin | line preview | `active` | its file |
| `orphaned` | cut pin, dimmed by icon artwork | line preview | `orphaned — the line was removed` | its file |
| `missing-file` | warning icon | `missing` | `the file no longer exists` | its last known file node |

`orphaned` and `missing-file` never share wording. The distinction tells the user what action is
available: re-pin an orphaned line, or restore/delete a missing file. See the
[glossary](../glossary.md).

A file node whose pins are **all** missing is still rendered, with the warning icon and a `missing`
description. Removing the node would silently discard the user's only record of the pin.

---

## 5. Grouping and Sorting

| Level | Grouping | Order |
| :--- | :--- | :--- |
| Root | Workspace folders (only when the workspace has more than one) | Folder order as declared by the workspace, not alphabetical |
| Files | Per folder | `relativePath`, compared with `Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })` |
| Pins | Per file | `line` ascending, then `createdAt` ascending |

Numeric collation makes `file2.ts` sort before `file10.ts`, which is what users expect and what plain
string comparison gets wrong.

**Folder level is collapsed away in single-folder workspaces.** A three-level tree whose top level has
exactly one child is a wasted click. The folder node appears only when the workspace genuinely has
multiple folders, which is also when the folder label carries information.

Folders with no pins in their active profile are omitted, so an empty multi-root profile still shows the
welcome state instead of a list of empty folders.

---

## 6. Refresh Strategy

The tree must not rebuild on every keystroke. Pin line numbers change constantly while typing, but the
**set** of pins rarely changes.

| Change | Refresh |
| :--- | :--- |
| Pin added or removed | Refresh the affected `FileNode` |
| Pin moved by an edit batch | Refresh the affected `FileNode` (labels show line numbers) |
| Pin status changed | Refresh the affected `FileNode` |
| Branch switched (bulk) | Refresh the root |
| Workspace folder added or removed | Refresh the root |
| Pin state unchanged | No event |

Granular refresh is `_onDidChangeTreeData.fire(element)` with the **cached node object** whose identity
key matches (VS Code resolves the refresh by object reference, not by a rebuilt equal object). A file
node is used for pin add/remove/move/status; the root (`undefined`) is used when a file node did not
exist yet or a file became empty, because the parent's child list must change. VS Code replaces the
whole tree when `fire()` is called with `undefined`, which on a large profile is visible as a flicker —
hence per-file refresh for edits.

All refresh requests pass through the scheduler's **tree lane** (200 ms, see
[visual layer §6](visual-layer.md#6-redraw-scheduler)). The provider accumulates dirty file URIs and
drains them in one lane callback, so typing generates at most one repaint per window. Stable
`TreeItem.id` values keep expansion and selection across a root refresh.

`getChildren` reads a snapshot from `PinManager` and never mutates pins. It must be safe to call at
any time, including while a batch is being applied.

---

## 7. View Badge and Title

| Element | Value |
| :--- | :--- |
| `view.badge` | `{ value: pinsInActiveProfile, tooltip: "1 pin on <branch>" / "N pins on <branch>" }`; cleared (`undefined`) when zero |
| `view.description` | active branch name for a single-folder workspace; omitted when multiple folders show their own branch |

The badge is the cheapest way to answer "do I have anything pinned here?" without expanding the view.
A badge of `0` is not shown, because a visible zero looks like an error state.

---

## 8. Commands and Menus

| Where | Item | Command | Notes |
| :--- | :--- | :--- | :--- |
| Pin item, single click | `PinNode` | `pinpoint.jumpTo` | Opens and reveals |
| Pin context menu | `PinNode` | `pinpoint.setNote` | Adds, edits, or clears the note without opening the file |
| Pin context menu | `PinNode` | `pinpoint.setTags` | Adds, edits, or clears the tags; the tooltip lists them as `#tag` |
| Pin context menu | `PinNode` | `pinpoint.removePin` | Removes without opening the file |
| File context menu | `FileNode` | `pinpoint.revealFile` | Opens the file without jumping |
| View title | — | `pinpoint.refresh` | Forces a full rebuild; exists for support, not daily use |
| View welcome | empty state | `pinpoint.togglePin` | Pins the current line from the empty state |

`pinpoint.refresh` also re-runs the decoration pass for visible editors. It re-resolves `.git/HEAD` for
every folder through `GitBranchResolver` before rebuilding, so a missed watcher event is recoverable
from the command.

Context menus are gated by the `contextValue` values in §3, using `view/item/context` menu
contributions. `pinpoint.removePin` takes the pin id and never depends on the active editor, so it
works for closed files.

---

## 9. Navigation and Reveal

Clicking a pin (or invoking `pinpoint.jumpTo` from the command palette with a selected pin):

1. `showTextDocument(uri, { preview: false, preserveFocus: false })`.
   `preview: false` because a pin is a destination the user chose deliberately; replacing the previous
   tab would be hostile to a "go back and forth between three pins" workflow.
2. Clamp the line to the document.
3. Set the selection to the line start, which also places the CodeLens on that line.
4. `revealRange(new Range(line, 0, line, lineLength), TextEditorRevealType.InCenter)`.

If the pin is `missing-file`, the command shows a notification naming the path and offers no reveal;
opening a non-existent URI would surface a raw VS Code error.

After the editor reveal, `treeView.reveal(pinNode, { select: true, focus: false, expand: true })`
selects the row in the sidebar and expands its ancestors through `getParent`. That is a one-way reveal
of the pin the user jumped to; continuous editor → tree following is still deferred.

**Tree follows the editor (not implemented in v1).** Selecting the pin in the tree when the cursor
enters a pinned line would be a useful bidirectional sync, but it requires listening to every selection
change and calling `reveal()` with `focus: false`, which fights the user's own tree navigation. Deferred
and recorded in the [roadmap](../roadmap/implementation-plan.md).

---

## 10. Empty States

| Condition | Presentation |
| :--- | :--- |
| No pins in the active profile | `viewsWelcome` content: how to pin, plus a command link |
| All pins belong to other branches | Same welcome text, with the branch named in `view.description` |
| Workspace has no folders | `viewsWelcome` content explaining that a folder must be open |
| Read-only mode (newer schema, [data-model §4](data-model.md#4-migrations)) | `viewsWelcome` warning explaining the version mismatch, plus `view.message` so the warning is visible even when pins are listed |

An empty tree with no explanation is indistinguishable from a broken extension.

---

## 11. Performance Notes

| Concern | Rule |
| :--- | :--- |
| `getChildren` cost | Built from the snapshot; no file system calls, no `lineAt`, no awaits |
| Node construction | Identity nodes cached per refresh key; display fields are read from the snapshot in `getTreeItem`, so a cached node never goes stale |
| Large profiles | A profile with 500 pins over 100 files creates 101 nodes per root expansion; acceptable. Branching deeper (per directory) is deliberately not done |
| Refresh storm | Coalesced in the 200 ms tree lane |
| File icon resolution | `resourceUri` lets VS Code supply the file icon; do not resolve icons manually |

---

## 12. Accessibility

| Requirement | Implementation |
| :--- | :--- |
| Readable label | `accessibilityInformation.label` includes the line number and the status **word**, not just the icon |
| Distinguishable icons | Three different silhouettes |
| Keyboard navigation | Native tree behavior; every action also has a command with a keybinding or palette entry |
| Tooltip as text | Pin details are plain text in Markdown, and user notes are escaped |
| High contrast | Codicons follow the theme; pin artwork has a dark and a light variant, the only literal colours |

---

## 13. Test Matrix

| ID | Scenario | Expected |
| :--- | :--- | :--- |
| **TV-01** | Multi-root workspace, two folders on different branches | Each folder shows its own pins under its own folder node |
| **TV-02** | Single-folder workspace | No folder node; files at the root |
| **TV-03** | Delete a pinned file | File node remains with the warning icon and `missing`; its pins are listed |
| **TV-04** | Delete a pinned line | Pin item remains, described as `orphaned`, dimmed icon |
| **TV-05** | Type continuously for 3 s | At most one tree refresh per 200 ms window; no flicker or collapse-state reset |
| **TV-06** | Click a pin | File opens non-preview, line revealed at center, CodeLens appears on that line |
| **TV-07** | Badge with 0, then 1, then 0 pins | Badge hidden, then `1`, then hidden again |
| **TV-08** | Branch switch while the tree is expanded | Tree shows the new branch's pins; folder expansion preserved |
| **TV-09** | Note containing `[x](command:...)` | Rendered as literal text in the tooltip; no command link |
| **TV-10** | A pin removed between refresh and render | Placeholder row with `contextValue` `pinpoint.placeholder`, so no inline actions |
