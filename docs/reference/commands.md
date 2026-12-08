# Command Reference

**Purpose:** The complete contract for every command PinPoint registers: identifier, arguments,
behavior, preconditions, and failure modes.
**Audience:** User and contributor.
**Source of truth:** this document for behavior; `src/commands/` and `package.json` for the
implementation.
**Status:** all seven commands are registered in `src/commands/index.ts` and declared in `package.json`.
`pinpoint.removePin` and `pinpoint.revealFile` are hidden from the palette and reached from tree menus.

Command IDs are copy-exact. They appear in `package.json`, in CodeLens and hover command links, and in
user keybindings; a rename is a breaking change requiring a `CHANGELOG` entry.

---

## 1. Inventory

| ID | Title | Keybinding | Arguments | Visible in palette |
| :--- | :--- | :--- | :--- | :--- |
| `pinpoint.togglePin` | PinPoint: Toggle Pin | `Ctrl+Alt+P` / `Cmd+Alt+P` | optional `[uri, line]` | Yes |
| `pinpoint.jumpTo` | PinPoint: Jump to Pin | — | optional `[pinId]` or a pin tree node | Yes |
| `pinpoint.setNote` | PinPoint: Set Note | — | optional `[pinId]` or a pin tree node | Yes |
| `pinpoint.setTags` | PinPoint: Set Tags | — | optional `[pinId]` or a pin tree node | Yes |
| `pinpoint.removePin` | PinPoint: Remove Pin | — | required `[pinId]` or a pin tree node | **No** (hidden) |
| `pinpoint.revealFile` | PinPoint: Reveal File | — | required `[uri]` or a file/pin tree node | **No** (hidden) |
| `pinpoint.refresh` | PinPoint: Refresh Pins | — | none | Yes |

Tree menus pass the node object; the palette and tests pass a plain string. `pinIdFrom` and `uriFrom`
accept either, so `pinpoint.jumpTo`, `pinpoint.setNote`, `pinpoint.setTags` and `pinpoint.removePin` work unchanged from a
menu, a CodeLens-style link, or a test.

`removePin` and `revealFile` are hidden from the command palette because they require an argument
that only a tree item supplies. Invoking them from the palette would either fail or need a picker
that duplicates `jumpTo`. Hidden via a `commandPalette` menu entry with `when: false`
([contributions](contributions.md)).

All commands return `Promise<void>`. None of them throws: every failure is either a notification from
the catalogue in §9 or an output-channel line, and the registration wrapper catches anything that
escapes.

---

## 2. `pinpoint.togglePin`

**Title:** PinPoint: Toggle Pin · **Keybinding:** `ctrl+alt+p` / `cmd+alt+p` when `editorTextFocus`

```
pinpoint.togglePin(uri?: string, line?: number)
```

| Aspect | Contract |
| :--- | :--- |
| No arguments | Uses `window.activeTextEditor`; returns silently if there is none |
| With arguments | `uri` is a `Uri.toString()` value; `line` is 0-indexed. Used by the CodeLens and the gutter hover |
| Target resolution | `uri` is resolved to an open document, or opened through `workspace.openTextDocument`. The workspace-folder check happens in `PinManager.createPin` |
| Branch freshness | Before creating a pin, the folder's branch is re-resolved if the cache is stale (`ensureFresh`), so a pin created just after an external `git checkout` lands in the correct profile |
| Existing pin at `(uri, line)`, any status | **Removes it.** Toggling never stacks a second pin on an occupied line |
| No pin at `(uri, line)` | Creates an `active` pin, capturing `textPreview` from the line |
| Cursor on a pinned line, no args | Removes that pin |

Argument handling matters because the CodeLens and the hover pass the URI and line captured when the
lens was rendered. If the cursor has since moved, the arguments still describe the line the user
clicked, so they win over the current selection.

### 2.1 Preconditions checked before any mutation

| Condition | Result |
| :--- | :--- |
| Argument pair is malformed (non-string `uri`, or a `line` that is not an integer `>= 0`) | Error logged; no change; no notification (the arguments came from PinPoint) |
| Document is `untitled:` | Warning: `PinPoint cannot pin an unsaved file. Save it first.` |
| `line` is not a valid integer, or `>= document.lineCount` | Error logged; no change; no notification (the arguments came from PinPoint) |
| Read-only mode (state written by a newer major, [data-model §4](../architecture/data-model.md#4-migrations)) | Warning: `PinPoint is read-only because its stored data was written by a newer version.` No change |
| Storage budget exceeded and the action would **create** a pin ([data-model §5](../architecture/data-model.md#5-storage-budget)) | Error naming the current size. No change. **Removal is still allowed** |
| File is outside every workspace folder | Warning: `PinPoint can only pin files inside the current workspace.` |
| Storage write fails later (flush) | Error logged to the `PinPoint` channel; the in-memory pin stays and the document is left dirty, so the next mutation retries. Nothing is rolled back |

The order is deliberate: the document and line are validated before read-only so the message names the
real problem, and read-only is checked before the branch refresh so a read-only session does no work.
The workspace-folder check runs last, inside `PinManager.createPin`, because only the registry knows
the folder set.

### 2.2 Effects

1. `PinManager` mutates the active folder's branch bucket.
2. `onDidChangePins` fires with reason `added` or `removed`.
3. Decorations render after the debounce; the tree refreshes on its lane; the CodeLens refreshes if
   the affected line is the cursor line.
4. Persistence is scheduled on the normal flush (500 ms), not written synchronously.

There is no undo entry. A mis-toggle is corrected by toggling again.

---

## 3. `pinpoint.jumpTo`

**Title:** PinPoint: Jump to Pin · **Keybinding:** none

```
pinpoint.jumpTo(pinId?: string)
```

| Invocation | Behavior |
| :--- | :--- |
| Tree item click / context menu | Argument is the pin id |
| Command palette, no argument | Opens a `QuickPick` of pins in the active profile |
| Argument names an unknown pin | Notification: `That pin no longer exists.` No other effect |

### 3.1 QuickPick

| Element | Content |
| :--- | :--- |
| Placeholder | `Jump to a pin` |
| Item label | `relativePath` |
| Item description | `line N` (1-indexed) |
| Item detail | `textPreview`, then `note` on a second line if present |
| Sort | The same order as the tree: file path, then line |
| Item count | All pins in the active profile, across all folders in a multi-root workspace |
| Empty list | The command shows `No pins in <branch>.` and returns |

### 3.2 Reveal behavior

1. `showTextDocument(uri, { preview: false, preserveFocus: false })`.
   `preview: false` because a pin is a deliberate destination; replacing the current tab would break
   the back-and-forth workflow between three pins.
2. Clamp `line` to `document.lineCount - 1`.
3. `selection = new Selection(line, 0, line, 0)` — this also places the CodeLens on the line.
4. `revealRange(new Range(line, 0, line, lineLength), TextEditorRevealType.InCenter)`.
5. Select the pin's row in the sidebar and expand its ancestors (`treeView.reveal` with
   `select: true, focus: false`). Continuous editor → tree following remains deferred.

### 3.3 Failures

| Condition | Result |
| :--- | :--- |
| Pin status is `missing-file` | Error: `PinPoint: <path> no longer exists.` No document is opened |
| Pin status is `orphaned` | Opens normally at the stored line. The gutter shows the orphaned icon; the status bar is not involved |
| File cannot be opened (permissions, deleted since last check) | Error with the underlying message |
| Read-only mode | **Allowed.** Navigation is not a mutation |

---

## 4. `pinpoint.setNote`

**Title:** PinPoint: Set Note · **Keybinding:** none · **Arguments:** optional `[pinId]`

```
pinpoint.setNote(pinId?: string)
```

| Aspect | Contract |
| :--- | :--- |
| With `pinId` | Edits that pin's note, even in a closed file |
| With an unknown `pinId` | Logged, no notification |
| Without arguments | Targets the pin on the active editor's cursor line, any status |
| No pin on the cursor line | Info: `No pin on this line.` No prompt is shown |
| Input | `showInputBox` pre-filled with the existing note, placeholder `Leave empty to remove the note` |
| Empty result | Removes the note; the pin itself is kept |
| Cancelled input | No change |
| Validation | Maximum 2000 characters, enforced in `validateInput` and again in `PinManager.setNote` |
| Effect | Fires `onDidChangePins(status)` so the note suffix and tooltip update; persistence is scheduled |
| Read-only mode | Blocked |
| Storage over budget | Blocked, because a note is new data ([data model §5](../architecture/data-model.md#5-storage-budget)) |

Notes are plain text. Markdown is stored verbatim and displayed as text, so a note containing a
command link cannot become clickable.

---

## 4a. `pinpoint.setTags`

**Title:** PinPoint: Set Tags · **Keybinding:** none · **Arguments:** optional `[pinId]`

```
pinpoint.setTags(pinId?: string)
```

| Aspect | Contract |
| :--- | :--- |
| Target | Same as `pinpoint.setNote`: the given pin, else the pin on the cursor line |
| Input | `showInputBox` pre-filled with the current tags joined by a comma and a space, placeholder `review, api` |
| Parsing | `parseTags`: split on commas and whitespace, strip a leading `#`, lowercase, remove duplicates |
| Empty result | Removes all tags; the pin itself is kept |
| Cancelled input | No change |
| Validation | At most 10 tags, each at most 32 characters, checked in `validateInput` and again in `PinManager.setTags`. Over-limit input is rejected, never truncated |
| Effect | Fires `onDidChangePins(status)` so the tooltip updates; persistence is scheduled |
| Read-only mode | Blocked |
| Storage over budget | Blocked when adding tags; clearing them is always allowed |

Tags are scoped to the active branch profile, like the pins that carry them
([ADR-0007](../decisions/0007-user-editable-pin-tags.md)).

---

## 5. `pinpoint.removePin`

**Title:** PinPoint: Remove Pin · **Keybinding:** none · **Arguments:** `[pinId: string]`

| Aspect | Contract |
| :--- | :--- |
| Source | Pin item's inline action and context menu |
| Requires an open document | **No.** Works for pins in closed files, which is the point |
| Unknown id | Logged, no notification |
| Read-only mode | Blocked with the read-only warning |
| Effect | Removes the pin from whichever branch bucket contains it, fires `onDidChangePins(removed)` |

This exists separately from `togglePin` because toggling requires the line's document to be the one
under the cursor; the tree must be able to delete a pin without opening anything.

---

## 6. `pinpoint.revealFile`

**Title:** PinPoint: Reveal File · **Keybinding:** none · **Arguments:** `[uri: string]`

Opens the file at its current cursor position without revealing a specific pin. Intended for a file
node in the tree whose pins are all orphaned or missing: the user wants to look at the file, not at a
stale line.

| Condition | Result |
| :--- | :--- |
| File exists | `showTextDocument` with `preview: false`; no reveal |
| File missing | Error: `PinPoint: <path> no longer exists.` |
| Read-only mode | Allowed |

---

## 7. `pinpoint.refresh`

**Title:** PinPoint: Refresh Pins · **Keybinding:** none · **Arguments:** none

Forces a full tree rebuild and a full decoration pass for visible editors. It re-resolves the branch
for every workspace folder before rebuilding, which makes it the manual recovery path when a watcher
event was missed ([branch isolation §4](../architecture/branch-isolation.md#4-when-the-branch-changes)).

Re-resolution runs through `GitBranchResolver.resolveAll`; any folder whose branch changed receives a
`bulk` event, and every open document is reconciled against its live text so pins return to a real
status after a missed checkout. It is a support command, not part of normal use. It is contributed in
the view's title bar and remains available from the command palette.

| Condition | Result |
| :--- | :--- |
| Read-only mode | Allowed; nothing is written |
| No workspace folder | Tree shows the welcome state |
| A folder's branch changed | `bulk` event for that folder; open documents are reconciled |

---

## 8. Context Keys

| Key | Type | Set when |
| :--- | :--- | :--- |
| `pinpoint.readOnly` | `boolean` | Stored state has a newer major version; all mutations are refused |
| `pinpoint.hasPins` | `boolean` | The active profile contains at least one pin; used to enable palette entries |

Both are set with `setContext` and updated on `onDidChangePins` and on activation. They are reset when
the command registrations are disposed, during extension shutdown.

---

## 9. Notification Catalogue

Every user-visible message, with its exact text. Inserting a value is shown as `<placeholder>`.

| Kind | Text | Triggered by |
| :--- | :--- | :--- |
| Warning | `PinPoint is read-only because its stored data was written by a newer version.` | Any mutation in read-only mode |
| Warning | `PinPoint cannot pin an unsaved file. Save it first.` | `togglePin` on `untitled:` |
| Warning | `PinPoint can only pin files inside the current workspace.` | `togglePin` outside folders |
| Error | `PinPoint storage is <size> (limit 512 KiB). Remove unused pins to continue.` | Creation over budget, or a note edit over budget |
| Error | `PinPoint: <path> no longer exists.` | `jumpTo` / `revealFile` on a missing file |
| Error | `PinPoint could not open <path>: <reason>` | The file exists but could not be opened (permissions, scheme) |
| Info | `No pins in <branch>.` | `jumpTo` with an empty profile; `<branch>` is the comma-joined set of active branches, or `default` |
| Info | `No pin on this line.` | `setNote` or `setTags` with no pin on the cursor line |
| Error | `That pin no longer exists.` | `jumpTo` with a stale id |
| Input validation | `A note is limited to 2000 characters.` | `setNote` input box, over the limit |
| Input validation | `PinPoint storage is full. Remove unused pins to add a note.` | `setNote` input box, non-empty note over budget |
| Input validation | `A pin can have at most 10 tags.` | `setTags` input box, too many tags |
| Input validation | `Tags are at most 32 characters: "<tag>".` | `setTags` input box, a tag over the limit |

Notifications are never used for a successful action. A pin appearing in the gutter is the feedback.

The following are **output-channel only**, never notifications, because they would nag on every edit:

| Level | Text | Triggered by |
| :--- | :--- | :--- |
| `warn` | `pin storage is <bytes> bytes; delete unused pins to keep it small` | Once per session when the document passes 128 KiB |
| `error` | `could not persist pins: <reason>` | A failed flush; the document stays dirty and the next mutation retries |
| `warn` | `stored pin state was written by a newer version; PinPoint is read-only` | Startup in read-only mode |
| `error` | `stored pin state is corrupt; quarantined under "<key>"` | Startup with an undecodable document |
| `warn` | `setting pinpoint.<key>: <problem>` | A setting value that needed defaulting, clamping or rounding |
| `warn` | `decoration render p95 <ms> ms over the last <n> renders` | The render budget is exceeded for a full sample window |

---

## 10. Invariants

| ID | Invariant |
| :--- | :--- |
| C1 | No command mutates state when `pinpoint.readOnly` is true. |
| C2 | No command throws; the registration wrapper catches anything that escapes and logs it. |
| C3 | `togglePin` never leaves two pins on one `(uri, line)` regardless of status. |
| C4 | Every command that takes a `uri` ends up with a pin that belongs to a workspace folder: the command resolves the document, and `PinManager.createPin` refuses a URI outside every folder. |
| C5 | Commands never write to storage synchronously; persistence is the scheduler's job. |
| C6 | A note is at most 2000 characters; an empty value removes it and keeps the pin. |

---

## 11. Related

- [Settings](settings.md) — every key these commands read
- [Contributions](contributions.md) — where the commands are declared
- [Internal API](internal-api.md) — the `PinManager` methods underneath
- [Visual layer §5](../architecture/visual-layer.md#5-codelens) — the CodeLens that invokes `togglePin`
- [Tree view §8](../architecture/treeview.md#8-commands-and-menus) — the menus that host the tree commands
