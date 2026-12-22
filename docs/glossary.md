# PinPoint Glossary

**Purpose:** Define the vocabulary used across all PinPoint documentation.
**Audience:** Users and contributors.
**Source of truth:** This file is normative. Where another document disagrees, this file wins and the other document is a bug.

Two terms are frequently confused and must never be treated as synonyms: **orphaned** and **missing-file**.

---

## Terms

| Term | Definition |
| :--- | :--- |
| **Anchor** | The `(line, column)` pair inside a `Pin` that identifies the tracked position. Only `line` is currently meaningful; `column` is reserved. |
| **Branch bucket** | The stored collection of pins belonging to one Git branch within one workspace scope. Buckets are keyed by branch name, with `default` used when no branch can be resolved. |
| **CodeLens** | A VS Code inline action rendered above a line. PinPoint uses one to offer a clickable "Pin line" action on the active cursor line. |
| **Decoration** | A visual overlay applied to a document range without modifying the text. PinPoint draws four effects — gutter icon, active-line hint, line background, and end-of-line note — using five decoration types (the gutter effect has separate active and orphaned types). |
| **Delta** | The net line displacement of a document edit, computed as newly inserted line count minus removed line count. Used to shift pins that sit below an edit. |
| **Gutter** | The narrow column left of the text editor where line numbers, breakpoints, and PinPoint's pin icons appear. |
| **Memento** | VS Code's storage API exposed as `context.workspaceState` (per-workspace) and `context.globalState` (per-user). PinPoint uses the workspace-scoped Memento only, under one key, `pinpoint.state`. |
| **missing-file** | A pin status meaning the file the pin pointed to no longer exists in the workspace. The pin record is retained so it can be recovered; the file itself has no content to anchor to. |
| **orphaned** | A pin status meaning the *file still exists* but the pinned line was deleted or the pinned text could not be re-located within the configured search radius. The pin is retained and shown as a cut, amber pin, but it no longer marks live code. |
| **Pin** | A persistent record associating a workspace file position with optional note and tags. Identified by a UUID. See `architecture/data-model.md`. |
| **Pin status** | One of `active`, `orphaned`, `missing-file`. `active` decorates and navigates normally; the other two are listed and navigable but drawn as the cut, amber pin. |
| **Profile** | The user-visible name for the set of pins attached to the currently resolved branch bucket. |
| **re-anchor** | The act of re-locating a pin's line by searching nearby lines for its `textPreview`, used when a naive delta would place the pin on unrelated code (formatting, cut/paste, external edits). |
| **Search radius** | The number of lines above and below a pin's expected position that re-anchoring will inspect. Configured by `pinpoint.searchRadiusLines`, default 25. |
| **textPreview** | A truncated copy of the pinned line's text captured at creation time, used for display in the tree view and as the key for re-anchoring. |
| **workspaceState** | The per-workspace `Memento` instance where pins are persisted, under the key `pinpoint.state`. Not shared between windows or machines; subject to the size budget in [data model §5](architecture/data-model.md#5-storage-budget). |

---

## Status transition rules

```
(new) --togglePin--> active
active --line deleted--> orphaned
active --file deleted--> missing-file
orphaned --pin line restored--> active
missing-file --file restored--> orphaned, then reconciled to active
any --togglePin--> (removed)
```

`orphaned` and `missing-file` must never be collapsed into a single "broken" status in code, UI text, or documentation: the recovery paths and the information available to the user differ.
