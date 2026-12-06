# ADR 0002: `workspaceState` over `globalState`

**Purpose:** Records why pins live in workspace state rather than global state or a file.
**Status:** Accepted — 2026-11-28
**Audience:** Contributor.
**Source of truth:** this ADR for the storage choice; [`data-model.md`](../architecture/data-model.md#2-persisted-state)
for the schema and limits.

---

## Context

Pins must survive a reload, belong to one workspace, and be invisible to version control. The storage
options in a VS Code extension are limited:

| Option | Where it lives | Scope |
| :--- | :--- | :--- |
| `context.workspaceState` | VS Code's per-workspace storage database | One workspace |
| `context.globalState` | VS Code's global storage database | All workspaces |
| A file under `.vscode/` | The user's repository | One workspace, visible to Git |
| `settings.json` | User or workspace settings | Configurable, synced, user-visible |
| A custom file in `globalStorageUri` | Extension storage directory | One machine, all workspaces |
| An external service | Somewhere else | Everything, with an account |

Requirements that discriminate:

1. Pins are **workspace-specific**; `main` in one project has nothing to do with `main` in another.
2. Pins must not **appear in `git status`** or create merge conflicts.
3. The extension must not need **filesystem write permissions**; that would also break on read-only
   workspaces.
4. Storage must work in **remote and virtual** workspaces, where the extension host may not have a
   writable local path.
5. Capacity needs are small but not trivial: hundreds of pins, tens of kilobytes.

## Decision

Use `context.workspaceState` with a single key, `pinpoint.state`, holding a versioned document
([DEC-011](../decisions/README.md#accepted) for the single-key part).

## Consequences

**Gained**

- **Workspace scoping is free.** Two projects never see each other's pins.
- **Zero repository footprint.** Nothing to commit, nothing to conflict, no `.gitignore` advice.
- **No filesystem permissions.** Works on read-only checkouts and in virtual workspaces.
- **No new file formats on disk** for the user to manage or back up by hand.
- **Simple lifecycle.** VS Code handles location, locking (weakly), and cleanup.

**Cost**

- **No sync between machines.** Settings Sync does not carry `workspaceState`.
- **Bound to the workspace path.** Reopening the folder elsewhere is a different workspace with no
  pins.
- **Size ceiling.** The document is written whole; a self-imposed 512 KiB cap exists
  ([data model §5](../architecture/data-model.md#5-storage-budget)).
- **Concurrent windows last-write-wins.** No merging, no locking
  ([data model §5.2](../architecture/data-model.md#52-concurrent-windows)).
- **Opaque to the user.** Pins cannot be inspected, diffed, or hand-edited without a debugging tool.
  The cost is real: a corrupt state is recoverable only through the quarantine backup.
- **Deleted with workspace storage.** Clearing VS Code's workspace data deletes every pin, with no
  export path in v1.

## Alternatives rejected

**`globalState`.** Every repository's pins share one bucket. Branch names collide across projects
(`main`, `develop`), and a pin in one project would be listed while working in another. Fixing that
requires embedding a repository identity in the key — at which point the storage is per workspace anyway,
with none of the scoping guarantees.

**A file in `.vscode/`.** Attractive because pins become reviewable and shareable. Rejected: it writes
into the user's repository, appears in diffs, conflicts on every branch merge, and requires write
permission in workspaces that are intentionally read-only. It also breaks the "pins are private notes"
model, since committing them publishes them.

**`settings.json`.** Settings are configuration, not data; hundreds of pins would bloat a file users
edit by hand, and settings sync would push one project's pins to another machine's unrelated project.

**A JSON file in `globalStorageUri`.** Gives full control and an easy export path, but reintroduces
filesystem writes, needs manual locking against two windows (which `workspaceState` already has a
weaker version of), and loses the free per-workspace scoping.

**A remote service.** Requires an account, a network call, and a privacy policy for data that is
inherently local. Contradicts the non-goals.

## Notes

If pin export becomes a requirement (it is listed as not implemented in
[known limitations](../guides/known-limitations.md#7-not-implemented)), the natural design is a command
that serializes the `pinpoint.state` key — not a change to where it lives.

Migration to another store would be a major schema event and is out of scope for 1.0.
