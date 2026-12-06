# ADR 0003: Standalone Git over the Git Extension API

**Purpose:** Records why branch detection reads `.git/HEAD` instead of depending on an extension.
**Status:** Accepted — 2026-11-28
**Audience:** Contributor.
**Source of truth:** this ADR for the choice; [`branch-isolation.md`](../architecture/branch-isolation.md)
for the algorithm, failure modes, and security scope.

---

## Context

Branch-aware pins need exactly one fact: the name of the branch checked out for each workspace folder.

Available sources:

| Source | What it offers | Coupling |
| :--- | :--- | :--- |
| `.git/HEAD` via `workspace.fs` | One line of text | None |
| `vscode.extensions.getExtension('vscode.git')` → `exports.getAPI(1)` | `Repository.state.HEAD.name` | Another extension's activation, API, and availability |
| `child_process.execFile('git', ['rev-parse', ...])` | Authoritative answer | A working `git` binary on the extension host's side |
| `parse-git-config` or similar | Parsed repository metadata | A runtime dependency ([ADR-0001](0001-zero-external-dependencies.md)) |

The blueprint already chose the first option. This ADR records why, because the tempting alternative is
the built-in extension and the cost of choosing wrong is a headline feature that silently degrades.

## Decision

Read `<folder>/.git/HEAD` through `vscode.workspace.fs`, handling both the directory form and the
`gitdir:` file form used by worktrees and submodules. Fall back to the profile name `default`.

Never import from `vscode.git`. Never execute `git`.

## Consequences

**Gained**

- **No activation-order dependency.** PinPoint works in a window where the Git extension is disabled,
  still activating, or absent.
- **No API coupling.** `vscode.git`'s repository state is a rich object with its own lifecycle; PinPoint
  would need to subscribe, wait, and handle its transitions to learn one string.
- **Works without Git installed.** The `git` binary is not required to read a file.
- **Predictable failure.** A missing or unreadable `.git` is a documented fallback, not an exception
  from another extension.
- **No security surface from executing a binary** with workspace-controlled arguments.

**Cost**

- **The file formats are ours to handle.** Directory `.git`, `gitdir:` files, relative paths with `..`,
  worktrees, submodules, detached HEAD, SHA-256 repositories (64-character hashes), and CRLF in `HEAD`
  are all PinPoint's problem, each with a test.
- **No remote refs or fast-forward knowledge.** PinPoint cannot know that `main` is ahead or that a
  branch was rebased; it only reads the checked-out name.
- **File watching is unreliable** on some platforms and remote file systems, so fallbacks (window focus,
  staleness, explicit refresh) are required ([C7](../roadmap/implementation-plan.md#6-corrections-carried-in)).
- **Remote and virtual workspaces** must work through `workspace.fs`; the blueprint's `fs/promises`
  version did not ([correction C2](../roadmap/implementation-plan.md#6-corrections-carried-in)).
- **A downgrade in fidelity for pending changes.** Repository status is not available, which is why
  PinPoint does not show modified-file indicators in the tree.

## Alternatives rejected

**The built-in Git extension API.** The most tempting option, and the one the blueprint explicitly
avoided. Rejected because:

- It is an extension, not a platform API. Users disable it, and it can be absent in restricted
  environments.
- Its activation must be awaited or its state subscribed to, which means PinPoint's branch correctness
  depends on another extension's startup timing.
- Its API changes between VS Code versions without the same stability guarantees as `vscode`.
- On a workspace with no repository, its state is empty rather than an explicit fallback, so the
  `default` profile logic would have to be duplicated anyway.

**Shelling out to `git rev-parse`.** Authoritative, and handles every repository layout. Rejected: it
requires Git on the host (not guaranteed in containers), adds process-spawn latency to a UI-visible
operation, executes workspace-controlled repository hooks in some configurations, and fails differently
on Windows shells.

**A parsing package.** Solves `gitdir:` normalization, but violates
[ADR-0001](0001-zero-external-dependencies.md) for a single line of text.

**No branch awareness.** Would remove an entire class of bugs and most of this ADR. Rejected because
branch-scoped profiles are the reason to choose PinPoint over a bookmark extension.

## Notes

The security consequence of trusting `gitdir:` is analyzed in
[branch isolation §9](../architecture/branch-isolation.md#9-security-scope): only `<gitdir>/HEAD` is
read, nothing is executed, and the value is validated before it becomes a storage key.
