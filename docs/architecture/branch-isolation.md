# Branch Isolation

**Purpose:** Define how PinPoint determines each workspace folder's current Git branch without the
Git extension, how it notices a change, and what it does when the answer is unavailable.
**Audience:** Contributor.
**Source of truth:** this document for behavior; `src/gitBranchResolver.ts` for the implementation.
**Status:** implemented — `GitBranchResolver` resolves `.git/HEAD` through `workspace.fs`, validates
names, watches for changes with debounce, and falls back on focus and staleness. `BR-01`–`BR-12` are
covered by `src/test/suite/branchResolver.test.ts` and `src/test/unit/branchResolver.test.ts`. The
switch-window rule and `reconcileDocument` are covered in `src/test/suite/lt.integration.test.ts`.

Related: [ADR-0003](../decisions/0003-standalone-git-over-git-extension-api.md) for why the Git
extension is not used, [ADR-0006](../decisions/0006-branch-keying-in-multi-root.md) for why branch
profiles are keyed per folder, and [data model §2](data-model.md#2-persisted-state) for the storage
shape this module feeds.

---

## 1. What This Module Answers

One question, per workspace folder: **which pin profile should be active right now?**

```
WorkspaceFolder  ──▶  GitBranchResolver  ──▶  branch string (or 'default')
                                                   │
                                                   ▼
                                          PinManager.activeBranch[folder]
```

It does not read commits, remotes, configuration, refs, or the index. It reads exactly three things:
whether `.git` exists and what type it is, the content of `.git` when that is a file, and one `HEAD`
file. That narrow scope is a security property ([§9](#9-security-scope)), not an optimization.

---

## 2. Why Not the Git Extension

| Consideration | Consequence |
| :--- | :--- |
| `vscode.git` is an extension, not a guarantee. It may be disabled, still activating, or absent in a remote/web context. | Pins would silently stop being branch-aware, which is the feature's headline. |
| Reading `extensions.getExtension('vscode.git')` couples PinPoint to another extension's activation order and internal repository API. | A change in that API breaks PinPoint with no error the user can act on. |
| The built-in API is asynchronous and event-driven with its own state machine (`Repository.state.HEAD`). | PinPoint would inherit a second source of truth for "which branch". |
| PinPoint needs a branch **name**, not repository state. | A 40-line resolver replaces a dependency. |

The cost of this choice is the work in §4: worktrees, submodules, detached HEAD, and remote file
systems. Those cases are enumerated, tested, and documented as limitations where they cannot be
solved.

---

## 3. Resolution Algorithm

Runs once per folder at activation, then only on an invalidation trigger (§4).

### 3.1 Steps

```
1. gitUri = Uri.joinPath(folder.uri, '.git')
2. stat(gitUri)
     not found                 -> DEFAULT, reason "no-git"
     any other error           -> keep the last branch, reason "read-error"
     FileType.Directory        -> headUri = Uri.joinPath(gitUri, 'HEAD')
     FileType.File             -> read gitUri, parse "gitdir: <path>"  (worktree or submodule)
                                  resolve <path> relative to folder.uri
                                  headUri = Uri.joinPath(resolvedDir, 'HEAD')
                                  unparseable -> DEFAULT, reason "bad-gitfile"
     anything else             -> DEFAULT, reason "unsupported"
3. raw = readText(headUri).trim()
     starts with "ref: refs/heads/"  -> branch = raw.slice("ref: refs/heads/".length)
     matches /^[0-9a-f]{40}([0-9a-f]{24})?$/  -> "detached"
     otherwise                        -> DEFAULT, reason "unparseable-head"
4. validate and normalize (§3.3); invalid -> DEFAULT, reason "invalid-name"
```

### 3.2 Reference implementation

```typescript
import * as vscode from 'vscode';

export type BranchReason =
  | 'ok' | 'no-git' | 'bad-gitfile' | 'unsupported'
  | 'unparseable-head' | 'invalid-name' | 'read-error';

export interface BranchResolution {
  branch: string;          // 'default' or a branch name; never empty
  reason: BranchReason;
  gitDir?: vscode.Uri;     // for logging and for watching the real HEAD
}

const DEFAULT = 'default';

export async function resolveBranch(
  folder: vscode.WorkspaceFolder,
): Promise<BranchResolution> {
  const gitUri = vscode.Uri.joinPath(folder.uri, '.git');

  let stat: vscode.FileStat;
  try {
    stat = await vscode.workspace.fs.stat(gitUri);
  } catch (err) {
    if (isNotFound(err)) {
      return { branch: DEFAULT, reason: 'no-git' };
    }
    return { branch: DEFAULT, reason: 'read-error' }; // caller keeps the last branch
  }

  let headUri: vscode.Uri;
  let gitDir: vscode.Uri;

  if (stat.type === vscode.FileType.Directory) {
    gitDir = gitUri;
    headUri = vscode.Uri.joinPath(gitUri, 'HEAD');
  } else if (stat.type === vscode.FileType.File) {
    let pointer: string;
    try {
      pointer = new TextDecoder().decode(await vscode.workspace.fs.readFile(gitUri));
    } catch {
      return { branch: DEFAULT, reason: 'bad-gitfile' };
    }
    const match = /^gitdir:\s*(.+)$/m.exec(pointer);
    if (!match) {
      return { branch: DEFAULT, reason: 'bad-gitfile' };
    }
    gitDir = resolveGitDir(folder.uri, match[1].trim());
    headUri = vscode.Uri.joinPath(gitDir, 'HEAD');
  } else {
    return { branch: DEFAULT, reason: 'unsupported' };
  }

  let raw: string;
  try {
    raw = new TextDecoder().decode(await vscode.workspace.fs.readFile(headUri)).trim();
  } catch {
    return { branch: DEFAULT, reason: 'read-error', gitDir };
  }

  if (raw.startsWith('ref: refs/heads/')) {
    const name = raw.slice('ref: refs/heads/'.length);
    return isValidBranchName(name)
      ? { branch: name, reason: 'ok', gitDir }
      : { branch: DEFAULT, reason: 'invalid-name', gitDir };
  }
  if (/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(raw)) {
    return { branch: 'detached', reason: 'ok', gitDir };
  }
  return { branch: DEFAULT, reason: 'unparseable-head', gitDir };
}
```

**Why `workspace.fs` and not `fs/promises`.** The blueprint's implementation imported `fs` and read
`path.join(folder.uri.fsPath, '.git', 'HEAD')`. That fails for every non-local workspace: Remote-SSH,
Dev Containers, WSL, and virtual file systems have no meaningful local `fsPath` on the extension
host's side of the boundary. `vscode.workspace.fs` is the only file API that works everywhere the
extension can run. This is correction C2 and it affects the module's test matrix (**BR-04**).

The shipped implementation is close to the sketch above but adds three things the sketch omits, all
in `src/gitBranchResolver.ts`:

| Addition | Why |
| :--- | :--- |
| `isNotFound(err)` check on the `stat` | A missing `.git` is `no-git`; any other stat failure is a `read-error` that keeps the last branch instead of pretending there is no repository |
| A 2 s timeout (`HEAD_READ_TIMEOUT_MS`) around the `HEAD` read and an optional `logger` | A hung network file system must not hang activation; the timeout becomes a logged `read-error` |
| A separate `resolveBranchAt(rootUri)` entry point | Tests and callers can resolve a bare folder URI without constructing a `WorkspaceFolder` |

A detached HEAD additionally logs the full commit SHA, so a support report can name it (§3.4).

### 3.3 Name validation

| Rule | Reason |
| :--- | :--- |
| Trim surrounding whitespace | A trailing newline is common; a space is not part of a valid ref name. |
| Non-empty | An empty key cannot be a profile name. |
| Length ≤ 200 | Bounds storage keys and tree labels. |
| No `\0`, `\n`, `\r`, or other C0 control characters | These break JSON round-tripping and tree rendering. |
| Case preserved | Git is case-sensitive on the file system; lower-casing would merge `Feature/x` and `feature/x`. |
| `/`, `-`, `_`, `.`, digits, letters, and non-ASCII allowed | Git permits all of these; rejecting them would silently fall back to `default` for legitimate branches. |

The validated name is the **storage key**, used verbatim. No slugging, no hashing: a user who renames
a branch on disk and expects their pins to follow must at least be able to see which profile they are
in.

### 3.4 Detached HEAD

Detached HEAD resolves to the single profile name `detached` — **not** `detached-<sha7>`.

Rationale (correction C4): a short SHA changes with every checkout, so a SHA-keyed profile creates a
new, empty profile every time the user inspects an old commit, and strands the previous one in
storage. The user experience is "my pins disappeared" on each checkout. A single `detached` bucket is
imperfect — two different detached commits share it — but it is predictable, and moving between
commits is exactly the workflow where position stability matters least.

The full SHA is written to the `PinPoint` output channel on resolution, so a support report can name
the exact commit.

### 3.5 `.git` as a file: worktrees and submodules

`git worktree add` and `git submodule` both replace the `.git` directory with a file containing
`gitdir: <path>`. The path is usually relative and may point outside the workspace folder:

| Case | `gitdir` points to | `HEAD` lives there | Branch semantics |
| :--- | :--- | :--- | :--- |
| Normal clone | — | `.git/HEAD` | As usual |
| Worktree | `…/.git/worktrees/<name>` | inside that directory | Per-worktree branch; correct to use it |
| Submodule | `…/.git/modules/<name>` | inside that directory | Usually detached → `detached` |

The resolver deliberately does **not** read `commondir`. For a worktree, `commondir` names the parent
repository's `.git`, but the per-worktree `HEAD` is the authoritative one, and following `commondir`
would report the main worktree's branch instead.

### 3.6 Path normalization for `gitdir`

`Uri.joinPath` does not resolve `..` segments, and `gitdir` values use forward slashes even on
Windows. Normalization is explicit:

1. Replace `\` with `/`.
2. Split on `/`, dropping empty segments.
3. If absolute (leading `/`, or a drive prefix such as `C:`), rebuild the path absolutely rather than
   appending it to the folder path.
4. Otherwise start from `folder.uri.path` and apply each segment, resolving `..` by popping and
   ignoring `.`.
5. Reject the value if it is longer than 1024 characters or contains more than 12 `..` segments.
6. Return `folder.uri.with({ path: resolvedPath })`, preserving scheme and authority.

---

## 4. When the Branch Changes

Git updates `HEAD` by writing `HEAD.lock` and renaming it over `HEAD`. A file watcher therefore sees a
delete and a create, not a write. The resolver must not act on a single event.

| Trigger | Timing |
| :--- | :--- |
| `.git` watcher event (directory replaced, or a worktree's `.git` file) | Mark the folder pending, debounce 250 ms, then re-resolve `gitdir` and `HEAD` |
| Resolved `<gitdir>/HEAD` watcher event (outside the folder) | Mark the folder pending, debounce 250 ms, then resolve |
| Window regains focus | Resolve every folder immediately; catches missed events |
| Active editor changes | Resolve if the last resolution for that folder is older than 5 s |
| `pinpoint.togglePin` invoked | Resolve if older than 5 s, before creating the pin |
| `pinpoint.refresh` invoked | Force-resolve every folder, then reconcile open documents |
| Workspace folders added or removed | Add or dispose that folder's watchers |
| `deactivate()` | Dispose all watchers |

The resolver watches `.git` itself and, once `gitdir` is known, `<gitdir>/HEAD`. Watching `.git`
catches a worktree whose `.git` file is rewritten; watching the resolved `HEAD` catches the normal
checkout, where `HEAD.lock` is renamed over `HEAD`. Both feed the same pending-and-debounce path, and
the watcher set is only rebuilt when the watched paths actually change, so a re-resolution does not
drop events in between.

**Watcher reliability (correction C7).** File watching of dot-directories is not guaranteed on every
platform, and is weakest on remote and virtual file systems. The focus and staleness triggers exist so
that a missed watcher event delays a profile switch by at most one focus change or five seconds,
rather than leaving the wrong profile active indefinitely.

### 4.1 Caching and event contract

```
cache: Map<folderUri, { branch, gitDir, resolvedAt }>
```

- Resolution is cached; the cache is the answer for every consumer.
- `onDidChangeBranch` fires **only** when the resolved name differs from the cached name. A repeated
  resolution of the same branch is silent; the tree must not rebuild on every focus change.
- A `read-error` is never cached: the previous branch is kept and no event fires, so a transient
  failure cannot look like a profile switch.
- `isPending(folderUri)` is true from the watcher event until the debounced resolution finishes, and
  stays true while a newer event has re-armed the debounce. The line tracker uses it to drop the
  checkout's document reloads (§6.1).
- Reads can overlap (focus, watcher, command). Each read takes a per-folder generation number; a read
  that finishes after a newer one started, or after its folder was removed, is discarded (**BR-11**,
  **BR-12**).
- `PinManager` reacts by switching `activeBranch` for that folder and emitting a **bulk** pin change:
  the visible pin set is replaced, not edited.

### 4.2 Sequence

```mermaid
sequenceDiagram
    autonumber
    participant Git
    participant FS as File system watcher
    participant GBR as GitBranchResolver
    participant PM as PinManager
    participant DC as DecorationController

    Git->>FS: HEAD.lock rename -> HEAD replaced
    FS-->>GBR: delete + create events
    GBR->>GBR: mark folder pending, debounce 250 ms
    GBR->>Git: read HEAD
    GBR->>GBR: compare with cache, clear pending
    GBR-->>PM: onDidChangeBranch(folderUri, "feature/auth")
    PM->>PM: activeBranch = "feature/auth"
    PM-->>DC: onDidChangePins(bulk)
    DC->>DC: schedule render, redraw from new bucket
    PM->>LT: reconcileDocument per open document
```

---

## 5. Failure Classification

The distinction that matters: **"there is no branch" is a valid answer; "I could not read it" is not
the same thing.**

| Condition | Result | Cache update |
| :--- | :--- | :--- |
| No `.git` (plain folder) | `default`, reason `no-git` | Cache `default` |
| `.git` unreadable due to permissions | Keep the last known branch; log at warning | **Do not** cache a fallback |
| `.git` is a file without a `gitdir:` line | `default`, reason `bad-gitfile` | Cache `default` |
| `HEAD` deleted mid-batch | Keep the last known branch; watcher will fire again | Do not cache |
| `HEAD` contains an unrecognized value | `default`, reason `unparseable-head` | Cache `default` |
| Remote/virtual FS where `.git` cannot be stat-ed | Not found: `default`, reason `no-git`. Any other error: reason `read-error` | `no-git` caches `default`; `read-error` keeps the last branch and is not cached |
| Timeout reading `HEAD` (> 2 s) | Keep the last known branch; log | Do not cache |

Falling back to `default` on a transient read error would move the user's pins to an empty profile and
back, which looks like data loss. Falling back **permanently** on a genuine "no Git" answer is
correct, so the two must be distinguished at the point of failure, not later.

---

## 6. Interaction With `PinManager`

| Event | `PinManager` response |
| :--- | :--- |
| Folder first resolved | `setActiveBranch` swaps to the resolved branch; open documents are reconciled |
| Branch changed | Set `activeBranch`; emit `bulk`; persist on the normal flush schedule |
| Branch resolves to a name with no bucket | Do not create a bucket until the first pin; an empty profile is not written into storage, although `setActiveBranch` reads the bucket as an empty array |
| Folder removed from workspace | Dispose watcher; retain the bucket ([data model §6](data-model.md#6-folder-lifecycle)) |
| Resolution fails transiently | No change event; nothing is written |

### 6.1 The switch window

A `git checkout` rewrites the working tree while `HEAD` is changing, so VS Code reloads open
documents and fires `contentChanges` for text the user did not type. Applying those deltas to the
outgoing branch's pins would shift the wrong profile. The resolved rule (step 4.4):

1. A watcher-detected HEAD change marks the folder **pending** for the duration of the 250 ms debounce
   and the resolution that follows (`GitBranchResolver.isPending`).
2. While pending, `LineTracker` records the document version but applies **no** updates, so the
   outgoing branch's pins are untouched.
3. On the branch event, `PinManager.setActiveBranch` emits `bulk`, then each open document's incoming
   pins are reconciled from their `textPreview` against the text now on disk
   (`LineTracker.reconcileDocument`), so a pin whose code survived the checkout lands on the right line
   and one whose code vanished becomes `orphaned` rather than silently dropped.

The same reconciliation runs after a rename and after `pinpoint.refresh`, so all three paths that can
desynchronise a profile from a document share one implementation.

---

## 7. Test Matrix

| ID | Scenario | Expected |
| :--- | :--- | :--- |
| **BR-01** | Plain folder with no `.git` | `default`, reason `no-git`, pins usable |
| **BR-02** | Normal repository on `feature/auth` | `feature/auth`; editing `.git/HEAD` to another branch emits exactly **one** change event |
| **BR-03** | Detached HEAD | `detached`; two different commits resolve to the same profile |
| **BR-04** | Remote workspace (`vscode-remote` scheme) with a repository | Branch resolved through `workspace.fs`; no `fs` usage in the module |
| **BR-05** | Worktree where `.git` is a file | Branch of the worktree, not of the main checkout |
| **BR-06** | Submodule where `.git` is a file | Usually `detached`; no crash when `HEAD` is a raw SHA |
| **BR-07** | `.git` file with a relative `..` path | Correctly normalized; resolves |
| **BR-08** | `.git` exists but `HEAD` is unreadable | Last known branch retained; no event emitted; warning logged |
| **BR-09** | Branch names with `/`, unicode, and a trailing newline in `HEAD` | Name preserved exactly, newline trimmed |
| **BR-10** | Branch switched while the folder's pins are empty | `activeBranch` updates; no empty bucket is persisted |
| **BR-11** | A slow read finishes after a newer read | The newer answer stays; only it emits |
| **BR-12** | A read finishes after its folder was removed | Nothing is cached and nothing emits |

---

## 8. Known Limitations

| Limitation | Effect | Documented for users |
| :--- | :--- | :--- |
| Detached commits share one `detached` profile | Pins from two commits mix | [Known limitations](../guides/known-limitations.md) |
| `git branch -m` looks like a new branch | Old profile retained but unreachable | [Known limitations](../guides/known-limitations.md) |
| Watcher may miss events on some remote/virtual file systems | Profile switches on focus or after 5 s | [Known limitations](../guides/known-limitations.md) |
| `vscode.dev` (web) has no file system access to `.git` | Always `default` | [Known limitations](../guides/known-limitations.md) |
| Branch names are the storage key | Two branches differing only by case are distinct profiles; a rename loses the association | This document |

---

## 9. Security Scope

This module reads exactly three paths per workspace folder:

1. `.git` — `stat` only, to learn whether it is a file or directory.
2. `.git` file content — only when it is a file, and only to extract the `gitdir:` line.
3. `<gitdir>/HEAD` — to read the ref name.

It never reads `config`, `credentials`, `remotes`, `packed-refs`, `objects`, or any working-tree file.
It never executes `git`. It never writes into `.git`.

**Arbitrary-path consideration.** A malicious repository can set `gitdir:` to any path, including one
outside the workspace, causing PinPoint to read a file named `HEAD` there. The exposure is bounded by
design: only the last path segment `HEAD` is read, the whole file is read (a `HEAD` is one short line),
nothing is executed, and the content is used solely as a storage key and a tree label. Path length and
`..`-depth caps (§3.6) keep resolution from walking the file system. A resolved branch name is
validated before storage, so it cannot inject control characters into the tree.

These bounds are the reason the Git extension is not worth the dependency; see
[SECURITY.md](../../SECURITY.md).
