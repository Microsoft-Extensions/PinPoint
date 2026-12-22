# Data Model

**Purpose:** Define the `Pin` entity, the persisted storage document, the rules that keep stored pins
valid, and what happens when the schema changes or the storage budget is exceeded.
**Audience:** Contributor.
**Source of truth:** this document for the contract; `src/pinManager.ts` for the implementation.
**Status:** implemented - `src/pinManager.ts` is the source of truth. Persistence, validation,
migration and the storage budget are covered by `src/test/suite/persistence.test.ts`.

Related reading: [ADR-0006](../decisions/0006-branch-keying-in-multi-root.md) for why pins are keyed
per folder, [line tracking](line-tracking.md) for how `line` changes, and
[known limitations](../guides/known-limitations.md) for the storage consequences users will notice.

---

## 1. The `Pin` Entity

```typescript
export type PinStatus = 'active' | 'orphaned' | 'missing-file';

export interface Pin {
  id: string;            // UUID v4, assigned once, never reused
  uri: string;           // vscode.Uri.toString() — canonical, percent-encoded
  relativePath: string;  // display cache, refreshed on rename and on activation
  line: number;          // 0-indexed line in the document
  column: number;        // reserved: always 0, not read by any code path
  textPreview: string;   // normalized line text, max 200 chars
  status: PinStatus;
  note?: string;         // user annotation, max 2000 chars
  tags?: string[];       // user tags; set by pinpoint.setTags
  createdAt: number;     // epoch milliseconds
  updatedAt: number;     // epoch milliseconds; last mutation of any field
  branch?: string;       // denormalized bucket key; see §1.2
}
```

### 1.1 Field rules

| Field | Type | Required | Rule | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `id` | `string` | Yes | UUID v4 from `crypto.randomUUID()`. Unique across the whole state document. | Stable when a pin moves; never derived from position. |
| `uri` | `string` | Yes | `Uri.toString()` of the target file. This is the join key to the file system. | Use `toString()`, never `fsPath`: `fsPath` is platform-shaped and loses the remote/virtual scheme. |
| `relativePath` | `string` | Yes | `workspace.asRelativePath(uri)`, including the folder name when the workspace has more than one folder. | **Cache only.** Recomputed on activation and on rename. Never used as a key. |
| `line` | `number` | Yes | Integer, `>= 0`. 0-indexed, unlike the editor's displayed line numbers. | May exceed the document length while the pin is `orphaned` or the file is closed. |
| `column` | `number` | Yes | Always `0`. | **Reserved.** Present for forward compatibility with span-level pins. No code reads it; do not build on it. |
| `textPreview` | `string` | Yes | `lineText.trim()`, truncated to 200 characters with a trailing `…`. Must not contain newlines. | Both the display text and the re-anchor key. Trimming both ends makes re-anchoring survive re-indentation. |
| `status` | `PinStatus` | Yes | One of three values; see §1.3. | Never persisted as an unknown value; validated on load. |
| `note` | `string` | No | Plain text, max 2000 characters. Empty string is normalized to absent. | Markdown is not rendered; this is displayed as text in the tree hover. |
| `tags` | `string[]` | No | Max 10 entries, each max 32 characters. Lowercase, no `#`, no duplicates when written by `pinpoint.setTags`. | Set with `pinpoint.setTags`; limits live in `src/tags.ts` ([ADR-0007](../decisions/0007-user-editable-pin-tags.md)). An empty list is stored as absent. |
| `createdAt` | `number` | Yes | Epoch ms, set once at creation. | Used for stable ordering when two pins share a position. |
| `updatedAt` | `number` | Yes | Epoch ms, updated on every mutation including a line shift. | **Addition over the blueprint.** Needed to order equally-positioned pins deterministically and to reason about a pin's freshness during reconciliation. |
| `branch` | `string` | No | Must equal the bucket key that contains the pin. | **Denormalized.** The bucket key is authoritative; a mismatch is repaired on load (§7). Kept so an exported pin is self-describing. |

### 1.2 Why `branch` is duplicated

Storing the branch on the pin as well as in the bucket key is intentional redundancy, and the same
argument applies as for any cache: it is validated, not trusted. It exists so that:

- A single pin can be exported, pasted into an issue, or moved between profiles without losing its
  provenance.
- A corrupted bucket can be diagnosed in the stored JSON without cross-referencing keys.

The cost is one string per pin. The rule that keeps it safe is that **only the bucket key decides
which profile a pin belongs to**; on load, `pin.branch` is overwritten from the key.

### 1.3 Status

| Status | Meaning | Set by | Decorated |
| :--- | :--- | :--- | :--- |
| `active` | The pin's line exists and the pin marks it. | Creation; successful re-anchor; file restored. | Normal gutter icon, highlight, note. |
| `orphaned` | The file exists, but the pinned line was deleted or its text could not be found within the search radius. | Line deletion; failed re-anchor. | Amber, cut icon; listed under the file with a warning affordance. |
| `missing-file` | The file the pin referenced no longer exists in the workspace. | `workspace.onDidDeleteFiles`. | Amber, cut icon; grouped by the last known path. |

Transitions are defined once, in the [glossary](../glossary.md), and implemented in `LineTracker`
and the file-system handlers. `missing-file` takes precedence: a pin whose file is gone is never
`orphaned`, even if its line was also deleted.

---

## 2. Persisted State

### 2.1 One Memento key

Everything is stored under a **single** `workspaceState` key, `pinpoint.state`, holding a versioned
document:

```typescript
interface PersistedState {
  version: string;                             // semver, e.g. "1.0.0"
  folders: Record<string, FolderProfile>;      // key: WorkspaceFolder.uri.toString()
}

interface FolderProfile {
  activeBranch: string;                        // e.g. "feature/auth" or "default"
  pins: Record<string, Pin[]>;                 // key: branch name
}
```

One key, not several, because a pin move plus a branch switch must be written atomically. Splitting
`version`, `activeBranch`, and `pins` across keys — as the blueprint's flat example implies — allows
a crash between writes to produce a version that disagrees with its payload.

### 2.2 Example

```json
{
  "version": "1.0.0",
  "folders": {
    "file:///c%3A/Projects/api": {
      "activeBranch": "feature/user-auth",
      "pins": {
        "feature/user-auth": [
          {
            "id": "7d3f9b0e-2a41-4c8e-9f77-1b0c2d3e4f50",
            "uri": "file:///c%3A/Projects/api/src/auth.ts",
            "relativePath": "api/src/auth.ts",
            "line": 42,
            "column": 0,
            "textPreview": "export async function validateSession(token: string) {",
            "status": "active",
            "note": "Verify token expiration edge case",
            "createdAt": 1700000000000,
            "updatedAt": 1700000042000,
            "branch": "feature/user-auth"
          }
        ]
      }
    },
    "file:///c%3A/Projects/web": {
      "activeBranch": "default",
      "pins": {
        "default": []
      }
    }
  }
}
```

Note that the second folder is not a Git repository and therefore has a `default` profile, while the
first is on a feature branch. This is the case a single global branch key could not represent.

### 2.3 Access rules

| Operation | Path |
| :--- | :--- |
| Read all pins for the active editor's folder | `state.folders[folderUri].pins[activeBranch]` |
| Read pins for a file | the same array, filtered by `uri` |
| Create | push onto the active bucket, then schedule a flush |
| Remove | splice from whichever bucket contains the `id` |
| Move | mutate `line` and `updatedAt` in place, then schedule a flush |
| Switch branch | rewrite `activeBranch`, do not re-key existing pins |

Lookup by `id` scans the active bucket. That is `O(n)` per operation, which is deliberate: a profile
is expected to hold tens to low hundreds of pins, and the simplicity of one array beats maintaining
an index that must be kept consistent across every mutation path.

---

## 3. Identity and Uniqueness

### 3.1 Pin identity

- `id` is a UUID v4 assigned at creation, never derived from position, and never reused.
- A pin retains its `id` when its `line` changes. Code that renders pins must therefore key by `id`,
  not by line number.
- Two pins on different branches of the same file may share a position; they are independent records
  in different buckets.

### 3.2 Uniqueness rules

| Constraint | Rule | Enforcement |
| :--- | :--- | :--- |
| One active pin per position | At most one pin with `status === 'active'` may exist for a given `(uri, line)` within one branch bucket. | `togglePin` on an occupied line removes the existing pin instead of creating a second one. |
| Orphaned pins are exempt | Orphaned pins retain their last known `line` and do not block a new pin on that coordinate. | Creation checks only `active` pins. |
| Ids are globally unique | No two pins anywhere in the document share an `id`. | On load, duplicates are dropped and counted in the log (§7). |
| Duplicates across branches are allowed | The same file and line may be pinned independently on two branches. | Buckets are separate; no cross-bucket check. |

The uniqueness rule matters because the gutter can only render one icon per line. Allowing two
active pins on one line would make one of them invisible and therefore unremovable from the editor.

### 3.3 Inputs a pin provides to re-anchoring

The data model does not re-anchor; it supplies the inputs that [line tracking](line-tracking.md)
consumes:

| Input | Source | Used for |
| :--- | :--- | :--- |
| `textPreview` | stored | Matching the pinned line's content after a shift that a delta alone cannot explain |
| `line` | stored | Expected position before the edit batch |
| `searchRadiusLines` | `pinpoint.searchRadiusLines`, default 25 | How far from the expected position to look |
| Current document text | `TextDocument` | The candidate lines to compare against |

If the file is not open in an editor, re-anchoring is not attempted; the pin follows delta arithmetic
only, because reading every file on disk after every edit would be unbounded work.

---

## 4. Migrations

`version` is the only migration input. It is a semver string owned by the extension, not by the
workspace.

### 4.1 Read algorithm

1. Read `pinpoint.state`.
2. **Absent** → initialize `{ version: CURRENT, folders: {} }` and write on first change.
3. **Not an object, or `version` missing/unparseable** → treat as corrupt: copy the raw value to
   `pinpoint.state.backup.<ISO timestamp>`, log to the `PinPoint` output channel, then initialize an
   empty document. Never overwrite silently: nothing is written until the backup succeeds, and if
   the backup fails the session keeps its pins in memory only.
4. **Stored major < current major** → run the registered migration chain in order
   (`1.x → 2.x → …`). Migrations are pure functions over the document; the result is written once,
   after the whole chain succeeds.
5. **Stored major == current major** → read directly. Minor and patch differences are additive and
   must be tolerated without migration: unknown optional fields are preserved, not stripped.
6. **Stored major > current major** (the user downgraded the extension) → enter **read-only mode**:
   render pins, refuse mutations, show one warning per session. Writing with an older schema would
   destroy fields the newer version added.

### 4.2 Rules for writing a migration

- Migrations never lose user data. A field that cannot be mapped is carried forward under its old
  name.
- A migration is idempotent: running it twice on its own output must be a no-op.
- Every migration has a test that starts from a real stored fixture, not a hand-built object.
- `pinpoint.state.backup.<timestamp>` entries are never read by the extension; they exist only for
  manual recovery, and are pruned by the user.

---

## 5. Storage Budget

`workspaceState` is stored in VS Code's per-workspace state database. VS Code publishes no hard
numeric limit for a Memento, but its documentation is explicit that it is not for large payloads, and
every byte is written on every flush. PinPoint therefore imposes its own budget, measured as the
UTF-8 byte length of `JSON.stringify(state)`.

| Threshold | Behavior |
| :--- | :--- |
| `<= 128 KiB` | Normal. |
| `128 KiB – 512 KiB` | Writes still succeed. One warning per session with the current size, the pin count, and guidance to delete unused pins. New pins have `textPreview` truncated to 100 characters (from 200) to slow growth. |
| `> 512 KiB` | **Reject** new pins, new notes, and note edits with a notification naming the current size. Existing pins continue to move and render; deletions are still allowed. |

Sizing intuition: a pin serializes to roughly 250–300 bytes, so 128 KiB is around 450–500 pins, and
512 KiB around 1,800. Those are larger numbers than a normal user reaches, but a workspace that pins
generated files can get there.

These thresholds are **initial** and are to be validated by a measurement test once persistence
exists. Tightening them later is safe; loosening them is not, because a user who hit the wall has
already been trained to expect it.

### 5.1 Flush policy

| Trigger | Behavior |
| :--- | :--- |
| Any mutation | Mark dirty and schedule a flush after 500 ms of quiet. |
| Window loses focus | Flush immediately. |
| `deactivate()` | Cancel the timer and flush synchronously. |

### 5.2 Concurrent windows

`workspaceState` is scoped to the workspace, not to the window. Two windows open on the same folder
share the stored document, and there is no cross-window locking: the last flush wins. PinPoint does
not attempt to merge. The last writer's pins for the affected branch are what persist, which is
documented as a limitation rather than defended against with a conflict protocol.

---

## 6. Folder Lifecycle

| Event | Handling |
| :--- | :--- |
| Folder added to the workspace | `PinManager.setFolders` adds it under `default` with an empty bucket; the branch is resolved immediately and adopted when it arrives. Nothing is written until the first pin. |
| Folder removed from the workspace | Its bucket is **retained and hidden** (`PinManager.retained`). Removing a folder from a workspace is often temporary, and silently deleting pins for it would be unrecoverable. |
| Folder re-added | The existing bucket is restored from the retained set; if the branch changed while it was absent, the new branch starts empty and the old profile remains. |
| Workspace folder renamed on disk | When the rename arrives as a `FileRenameEvent`, `applyRenames` re-keys the folder bucket and rewrites every pin beneath it, so its pins stay reachable (P4-05). A folder moved outside VS Code is indistinguishable from a removal, so its bucket is retained under the old URI. |

Pruning retained buckets is an open sub-question in
[ADR-0006](../decisions/0006-branch-keying-in-multi-root.md#unresolved-sub-questions).

---

## 7. Validation on Load

Stored data is untrusted input: it may have been hand-edited, truncated by a crash, or written by a
different version. Validation runs once, in memory, before `PinManager` exposes any pin.

| Check | Failure handling |
| :--- | :--- |
| Document is an object with a string `version` | Quarantine and reinitialize (§4.1 step 3). |
| Each folder key parses as a URI | Drop the folder, log its key. |
| `activeBranch` is a non-empty string | Replace with `'default'`. |
| Each bucket value is an array | Drop the bucket, log. |
| Each `status` is one of the three values | Map unknown values to `'orphaned'` and log; a pin is never silently deleted for a status typo. |
| `line` is an integer `>= 0` | Drop the pin and log. A negative or fractional line cannot be rendered. |
| `uri` parses and has a scheme | Drop the pin and log. |
| `textPreview` is a string | Coerce to `''`, which makes the pin non-re-anchorable but still visible. |
| Duplicate `id` within the document | Keep the first, drop the rest, log the count. |
| `pin.branch` differs from its bucket key | Overwrite from the bucket key; the key is authoritative (§1.2). |

Every repair is counted, and a single summary line (`pin state loaded with N repair(s)`) is logged on
activation, so a user reporting "my pins look wrong" can be asked to check the `PinPoint` output
channel rather than guessing. Individual repairs are logged as they happen.

Two details the implementation pins down that a table cannot:

- A bucket for the folder's `activeBranch` is created if it was missing, so the active bucket is never
  `undefined`.
- `relativePath` is a display cache: it is recomputed for every loaded pin from its `uri` and the
  current folder set, rather than trusted from storage.

---

## 8. Privacy and What Is Not Stored

Pins are stored locally, per workspace, in plain text. A stored pin necessarily contains:

- **Absolute file paths**, inside `uri` and `relativePath`. This reveals workspace directory names
  and, in the `file://` scheme, the user's username.
- **The first 200 characters of pinned lines**, inside `textPreview`. Pinning a line containing a
  secret stores that secret.
- **User notes.**

These facts belong in the [security policy](../../SECURITY.md) and in the user guide's warning about
pinning sensitive lines. Nothing is transmitted anywhere; the exposure is local files, backups, and
anything the user pastes.

Deliberately **not** stored:

| Not stored | Why |
| :--- | :--- |
| Editor selections, scroll positions, open editors | Not pin state; VS Code already persists these. |
| Undo history | VS Code owns undo. PinPoint reacts to it, never replicates it. |
| Full file contents | Unbounded; the preview is sufficient to re-anchor. |
| Git remote, commit, or repository identity | Out of scope for branch profiles; see [SECURITY.md](../../SECURITY.md). |
| Anything global to the user | No `globalState`, no settings writes, no account. |
