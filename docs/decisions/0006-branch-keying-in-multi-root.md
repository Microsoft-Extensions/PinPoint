# ADR 0006: Branch Keying in Multi-root Workspaces

**Purpose:** Records why pins are keyed per workspace folder before branch.
**Status:** Accepted — 2026-11-28
**Supersedes:** the single `pinpoint.activeBranch` key described in §3.2 of the original blueprint.
**Audience:** Contributors.
**Source of truth:** This ADR for the decision; [`data-model.md`](../architecture/data-model.md) for
the resulting schema.

---

## Context

The blueprint stores pins as one map of branch name to pins, with a single
`pinpoint.activeBranch` string naming the current branch. That is sufficient for the common case:
one folder, one repository, one checked-out branch.

VS Code workspaces are not always that shape:

1. **Multi-root workspaces** combine folders that may belong to different repositories, and those
   repositories may be on different branches. A single active branch cannot describe the window.
2. **Branch names are not unique across repositories.** `main`, `develop`, and `release` appear
   everywhere. A global key merges two unrelated repositories' pins under one bucket name.
3. **Folders need not be repositories at all.** A mixed workspace may contain one folder under Git
   and one plain folder using the `default` profile.

The failure this creates is not merely cosmetic. With one active branch, a user in a multi-root
window sees either another folder's pins decorating their file, or none of their own — which reads
as data loss.

## Decision

Store pins per workspace folder, and branch within each folder:

```json
{
  "pinpoint.version": "1.0.0",
  "pinpoint.folders": {
    "file:///c%3A/Projects/api": {
      "activeBranch": "feature/auth",
      "pins": {
        "feature/auth": [ { "id": "pin-98a7c12f", "line": 42 } ]
      }
    },
    "file:///c%3A/Projects/web": {
      "activeBranch": "main",
      "pins": {
        "main": [ { "id": "pin-4e11b0aa", "line": 7 } ]
      }
    }
  }
}
```

Rules that follow from this:

- Each workspace folder resolves its own branch and maintains its own `activeBranch`.
- A single-folder workspace produces a map with exactly one entry; nothing special is required at
  read time.
- The folder key is `WorkspaceFolder.uri.toString()` — the same canonical form already used for
  `Pin.uri`, so both are stable under renames within a workspace.
- A file-system watcher on `.git/HEAD` exists per folder, and a HEAD change refreshes only that
  folder's subtree and decorations.
- The tree view groups `folder → file → pin` when more than one folder has pins, and collapses the
  folder level when only one does.

## Consequences

**Gained**

- Correct display in multi-root windows, including mixed Git and non-Git folders.
- No collision between repositories that share a branch name.
- Per-folder branch switching is independent, which is what users actually experience in the editor.

**Cost**

- Schema is one level deeper than the blueprint; every read goes through a folder accessor rather
  than a top-level map.
- Branch resolution and its watcher are per folder, so N watchers instead of one. Watchers are
  cheap; the refresh must still be scoped so a HEAD change in one folder does not redraw the others.
- The tree view must handle the folder level, and `reveal` must select the correct folder.
- Folders removed from the workspace leave orphaned buckets in storage. Retention is unresolved:
  see below.
- If a global-key version ever ships, a migration is required. None has shipped, so `pinpoint.version`
  starts at the per-folder shape.

## Alternatives rejected

**A — Single global branch key.** Simplest, and matches the blueprint exactly. Rejected: cannot
represent two branches at once, and merges same-named branches across repositories. The failure is
silent, which makes it worse than a crash.

**B — Composite key `branch@repoRoot`.** Fixes cross-repository collisions. Rejected: still cannot
show two folders on different branches simultaneously, which is the defining case.

**C — Branch stored on each pin, filtered at read time.** Keeps writes simple and reads flat.
Rejected: every decoration pass becomes an O(n) scan over all pins for the workspace, and switching
branches has no bucket boundary to swap, so invalidation is guesswork.

## Unresolved sub-questions

| Question | Current position |
| :--- | :--- |
| Retention for removed folders' buckets | Retain and hide; pruning requires a decision because pins in a temporarily removed folder would otherwise be lost. |
| Folder identity when a workspace folder is renamed on disk | Key stays the old URI; the folder appears as new and the old bucket is retained. Acceptable until a stable folder identifier is available. |
| Windows path casing in the folder key | Use the URI as reported by VS Code; do not normalize, to avoid rewriting keys mid-session. |
