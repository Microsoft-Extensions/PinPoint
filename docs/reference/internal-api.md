# Internal API

**Purpose:** The contracts between PinPoint's own modules, so a change in one can be made without
reading every call site.
**Audience:** Contributor.
**Source of truth:** this document for intent; the TypeScript source for exact syntax.
**Status:** implemented for `PinManager`, `LineTracker`, `ConfigStore`, `RenderScheduler`,
`RenderMetrics`, `DecorationController`, `PinCodeLensProvider`, `PinTreeDataProvider`,
`GitBranchResolver`, `FileSystemWatch`, `uriUtils`, and the commands module.

This is **not** a public API. Nothing here is exported from the extension's entry point, and no other
extension should import it. Breaking changes are allowed; the rule is that a change here updates this
document and the tests that name it, in the same PR.

---

## 1. Ownership Rules

These are the rules the whole design rests on. A violation is a bug even if the code appears to work.

| Rule | Consequence of violating it |
| :--- | :--- |
| `PinManager` is the only module that mutates a `Pin` or writes to storage | Two writers race; the gutter and the stored line disagree |
| `LineTracker` never mutates a `Pin`; it produces `LineUpdate[]` | A pin can be moved twice for one batch |
| Controllers (`DecorationController`, `PinTreeDataProvider`, `PinCodeLensProvider`) never write | Rendering becomes a source of truth |
| Commands call `PinManager` methods and nothing else | Business rules spread into the command layer |
| Event handlers never `throw` and never `await` | An exception breaks unrelated extensions; an await reorders vs the next keystroke |
| Everything disposable is disposed in `deactivate()` | Watchers and timers keep firing after unload |

---

## 2. Shared Types

```typescript
export type PinStatus = 'active' | 'orphaned' | 'missing-file';

export interface Pin {
  id: string;
  uri: string;
  relativePath: string;
  line: number;
  column: number;          // reserved, always 0
  textPreview: string;
  status: PinStatus;
  note?: string;
  tags?: string[];
  createdAt: number;
  updatedAt: number;
  branch?: string;
}

export interface Config {
  showCodeLens: boolean;
  decorationStyle: 'full' | 'gutter' | 'none';
  debounceMs: number;
  searchRadiusLines: number;
}

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
}

export type Result<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      reason:
        | 'read-only'
        | 'budget'
        | 'outside-workspace'
        | 'untitled'
        | 'not-found'
        | 'invalid';
    };

export interface PinChangeEvent {
  reason: 'added' | 'removed' | 'moved' | 'status' | 'bulk';
  folderUri: string;
  branch: string;
  uris: readonly string[];   // affected documents; all documents for 'bulk'
}
```

`Result` instead of exceptions is deliberate: the caller decides whether a refusal becomes a
notification. `PinManager` never shows UI.

### 2.1 `ConfigStore`

```typescript
export const DEFAULT_CONFIG: Readonly<Config>;
export const DEBOUNCE_RANGE: { min: 0; max: 2000 };
export const SEARCH_RADIUS_RANGE: { min: 0; max: 500 };

export function normalizeConfig(
  raw: Partial<Record<keyof Config, unknown>>,
  warn?: (key: keyof Config, message: string) => void,
): Config;

export class ConfigStore implements vscode.Disposable {
  readonly value: Config;                          // stable object, updated in place
  readonly onDidChange: vscode.Event<readonly (keyof Config)[]>;
  searchRadiusFor(resource: vscode.Uri | undefined): number;
  reload(): (keyof Config)[];
  dispose(): void;
}
```

| Member | Contract |
| :--- | :--- |
| `normalizeConfig` | Applies defaults and clamping; invalid values fall back and call `warn` ([settings §7](settings.md#7-reading-and-precedence)) |
| `value` | Mutated in place on reload so modules can hold a reference and always read current values |
| `onDidChange` | Fires with the changed keys only, after `affectsConfiguration('pinpoint')` |
| `searchRadiusFor` | Reads the `resource`-scoped value for one document, so multi-root folders can differ |
| Warnings | Deduplicated per `key:message` for the lifetime of the store, so a bad value logs once |

---

## 3. `PinManager`

```typescript
export class PinManager implements vscode.Disposable {
  constructor(deps: {
    storage: vscode.Memento;
    folders: readonly vscode.WorkspaceFolder[];
    logger: Logger;
    clock?: () => number;        // injectable for tests
    idFactory?: () => string;    // injectable for tests
    flushDelayMs?: number;       // defaults to FLUSH_DELAY_MS (500)
  });

  readonly onDidChangePins: vscode.Event<PinChangeEvent>;

  isReadOnly(): boolean;
  getActiveBranch(folderUri: string): string;
  pinsForFolder(folderUri: string): readonly Pin[];
  pinsForDocument(uri: string): readonly Pin[];
  findPin(pinId: string): Pin | undefined;

  togglePin(uri: string, line: number, textPreview: string): Result<Pin | undefined>;
  createPin(uri: string, line: number, textPreview: string, note?: string): Result<Pin>;
  removePin(pinId: string): Result<boolean>;
  setNote(pinId: string, note: string): Result<void>;
  setTags(pinId: string, tags: readonly string[]): Result<void>;

  applyUpdates(uri: string, updates: readonly LineUpdate[]): void;
  setActiveBranch(folderUri: string, branch: string): void;
  setFolders(folders: readonly vscode.WorkspaceFolder[]): void;
  applyRenames(renames: readonly UriRename[]): readonly string[];
  markMissing(paths: readonly string[]): readonly string[];
  clearMissing(uris: readonly string[], exists: (uri: string) => boolean): readonly string[];

  stateSizeBytes(): number;
  isOverBudget(): boolean;
  flush(): Promise<void>;
  dispose(): void;
}
```

`applyUpdates` takes no `reason` in the implementation: the event reason is derived from what changed
(`moved` when a line or preview changed, otherwise `status`). A `missing-file` pin keeps that status
whatever the tracker proposes.

| Member | Contract |
| :--- | :--- |
| `isReadOnly()` | `true` when the loaded document's major version exceeds the running one ([data-model §4](../architecture/data-model.md#4-migrations)). Set once at construction. |
| `getActiveBranch(folderUri)` | Never `''`. `'default'` if the folder is unknown |
| `pinsForDocument(uri)` | Returns a frozen array of the **active branch's** pins for that document. Never `undefined`; empty array instead |
| `pinsForFolder(folderUri)` | All pins in the folder's active branch, across documents |
| `findPin(pinId)` | Scans the active buckets only. A pin in another branch is invisible by design |
| `togglePin` | Removes any pin at `(uri, line)` regardless of status; otherwise creates. Applies the prerequisites in [commands §2.1](commands.md#21-preconditions-checked-before-any-mutation) |
| `createPin` | Validates URI and line; captures `textPreview` normalization; assigns `id`, `createdAt`, `updatedAt`; refuses a second `active` pin on the same line (`invalid`) |
| `removePin` | Works across all buckets of all folders, so a stale tree item can still delete; an unknown id returns `ok: true, value: false` |
| `applyUpdates` | Synchronous. Applies one batch, sets `updatedAt` on changed pins, emits **one** event with reason `moved` (or `status` when only statuses changed), then schedules a flush. `missing-file` always wins over a proposed status |
| `stateSizeBytes` | UTF-8 length of the serialized document; the input to the storage budget |
| `isOverBudget` | `true` above 512 KiB, which blocks new pins and notes but not removal |
| `setActiveBranch` | Updates the folder's active branch; emits `bulk` only when the value actually changes, and does not create an empty bucket |
| `setFolders` | Replaces the live folder set after `onDidChangeWorkspaceFolders`; a removed folder's bucket moves to the retained set, an added folder starts empty under `default` |
| `applyRenames` | Rewrites `uri`/`relativePath` for every pin at or beneath a renamed path, across all buckets; a colliding active pin is demoted to `orphaned`; emits `moved` per affected folder and returns the affected URIs |
| `markMissing` | Sets `missing-file` on every pin beneath a deleted path, keeping line and record; emits `status` and returns the affected URIs |
| `clearMissing` | Moves `missing-file` back to `orphaned` when `exists(uri)` is true, so a restore reconciles instead of staying stuck |
| `flush` | Serialized: a second call while a write is in flight awaits the in-flight write, then writes again if changes arrived meanwhile. Never rejects; a failure is logged, leaves the document dirty, and is retried up to three times with backoff, then again on the next mutation |
| `dispose` | Cancels the flush timer, performs a final synchronous write attempt, removes listeners |

### 3.1 Guarantees

| ID | Guarantee |
| :--- | :--- |
| PM1 | `onDidChangePins` is emitted **after** the in-memory mutation and **before** persistence completes |
| PM2 | One `applyUpdates` call emits exactly one event, no matter how many pins changed |
| PM3 | Arrays returned to consumers are frozen; mutation attempts throw in strict mode at development time |
| PM4 | A refused mutation (`ok: false`) emits no event and writes nothing |
| PM5 | `updatedAt` is non-decreasing per pin |

---

## 4. `LineTracker`

```typescript
export class LineTracker implements vscode.Disposable {
  constructor(deps: {
    pinManager: PinSource;               // pinsForDocument + applyUpdates
    config: Config;
    logger: Logger;
    radiusFor?: (uri: string) => number; // resource-scoped searchRadiusLines
    isBranchPending?: (uri: string) => boolean;
  });

  handle(event: vscode.TextDocumentChangeEvent): void;
  applyBatch(input: BatchInput): boolean;             // returns true when applied
  reconcileDocument(uri: string, source: TextSource): boolean;
  dispose(): void;
}

export interface ChangeInfo {
  sl: number; sc: number; el: number; ec: number;
  insertedLines: number;
  removedLines: number;
}

export interface LineUpdate {
  pinId: string;
  line: number;
  covered: boolean;
  contained: boolean;
  status?: PinStatus;      // set by reconciliation
  textPreview?: string;    // set when the preview must be refreshed
  merged?: boolean;        // the change ended on this pin's line
}
```

`handle` is a thin adapter: it filters, converts, computes, and calls `applyUpdates` once. All
decision-making lives in pure functions so it can be tested without a running editor.

`reconcileDocument` is the no-delta path used after a branch switch, a rename or `pinpoint.refresh`:
it re-anchors every non-`missing-file` pin from `textPreview` (exact line first, then the radius).

### 4.1 Pure functions

These import no `vscode` value (types only) and are the primary unit-test surface. The module also
contains the `LineTracker` class, which imports `vscode` for its document-change subscription; the
pure functions above never touch it.

```typescript
export function toChangeInfo(
  change: vscode.TextDocumentContentChangeEvent,
): ChangeInfo;

export function isCovered(line: number, change: ChangeInfo): boolean;

export function mapInside(
  line: number,
  change: ChangeInfo,
): { line: number; covered: boolean };

export function computeUpdates(
  pins: readonly Pin[],
  changes: readonly ChangeInfo[],
): LineUpdate[];

export function findNearestMatch(
  lines: readonly string[],
  preview: string,
  expected: number,
  radius: number,
  claimed: ReadonlySet<number>,
): number | undefined;

export function reconcile(
  pins: readonly Pin[],
  updates: readonly LineUpdate[],
  source: TextSource,
  options: ReconcileOptions,
): ReconcileResult;

export function searchDocument(
  pins: readonly Pin[],
  source: TextSource,
  radius: number,
): LineUpdate[];
```

| Function | Postcondition |
| :--- | :--- |
| `toChangeInfo` | `insertedLines` counts `'\n'` only; `removedLines = el - sl` |
| `isCovered` | Exactly [line tracking §3.1](../architecture/line-tracking.md#31-the-covered-predicate) |
| `mapInside` | Exactly [line tracking §3.2](../architecture/line-tracking.md#32-mapping-table), for changes that contain the line |
| `computeUpdates` | Sums deltas of changes above; does not run reconciliation |
| `findNearestMatch` | Nearest by absolute distance, lower line first; skips `claimed`; `undefined` if none |
| `reconcile` | Runs candidate resolution, orphan retry and drift correction; returns updates plus `driftSkipped` |
| `searchDocument` | The whole-document variant used by `reconcileDocument` and the A1 fallback |

Reconciliation, preview refresh, and collision resolution are performed by `reconcile` over a
`TextSource` (a `lineCount` plus `lineText(line)`), so they stay testable without an editor and never
materialise the document text. They are covered by LT-04 and LT-10–12.

### 4.2 Batch guards

| Guard | Where |
| :--- | :--- |
| Duplicate `document.version` | `LineTracker` keeps `Map<uri, number>` |
| Overlapping ranges (A1 violated) | `LineTracker` falls back to the whole-document search and logs |
| No pins in the document | Early return before any allocation |
| Empty `contentChanges` | Early return |
| Branch switch in flight | `isBranchPending(uri)` drops the batch and records the version |

---

## 5. `RenderScheduler`

```typescript
export class RenderScheduler implements vscode.Disposable {
  constructor(deps: { config: Config; logger: Logger });

  scheduleDecoration(uri: string, render: () => void): void;
  scheduleTree(refresh: () => void): void;
  scheduleCodeLens(refresh: () => void): void;
  flushNow(): void;
  dispose(): void;
}
```

| Member | Contract |
| :--- | :--- |
| `scheduleDecoration` | Restarts a 75 ms timer (from config) per URI. At most one pending render per URI; a later call replaces the callback |
| `scheduleTree` | 200 ms timer, one pending refresh; a second call is ignored, not queued |
| `scheduleCodeLens` | Microtask; coalesces multiple calls in one turn |
| `flushNow` | Runs all pending callbacks immediately. Used by `deactivate()` |
| `dispose` | Clears timers without running callbacks (after `flushNow`) |

The scheduler never throws from a callback: each invocation is wrapped, logged, and dropped.

---

## 6. `DecorationController`

```typescript
export function mediaUri(extensionUri: vscode.Uri, file: string): vscode.Uri;

export class DecorationController implements vscode.Disposable {
  constructor(deps: {
    context: vscode.ExtensionContext;
    pinManager: PinManager;
    config: Config;
    scheduler: RenderScheduler;
    logger: Logger;
  });

  refresh(uri: string): void;
  refreshAll(): void;
  recreateTypes(): void;   // called when decorationStyle changes
  dispose(): void;
}
```

| Member | Contract |
| :--- | :--- |
| `refresh(uri)` | Schedules a render for that document if an editor shows it; no-op otherwise |
| `refreshAll` | Schedules renders for every visible editor |
| `recreateTypes` | Disposes the five decoration types, creates new ones for the new style, clears and re-renders |
| `render` (private) | Reads pins, clamps lines, applies all five types; never mutates pins |

`mediaUri` joins `media/<file>` onto `context.extensionUri`, preserving the host scheme on remote and
virtual workspaces (UI-09). It must not build a `file:` URI with `fsPath`.

Rendering is idempotent: calling it twice with the same document and pins produces the same five
`setDecorations` calls.

### 6.1 Render metrics

```typescript
export const RENDER_BUDGET_MS = 8;
export const SAMPLE_WINDOW = 100;

export function percentile(samples: readonly number[], p: number): number;

export class RenderMetrics {
  constructor(deps: { logger: Logger; budgetMs?: number; windowSize?: number });
  record(durationMs: number): void;
  readonly p95: number;
  readonly count: number;
}
```

| Member | Contract |
| :--- | :--- |
| `record` | Adds one render duration to a fixed ring buffer; ignores negative/non-finite samples |
| `p95` | Nearest-rank 95th percentile of the samples currently held |
| Logging | Once per over-budget streak, to the `PinPoint` output channel; a return inside budget re-arms it |

`DecorationController.render` measures with `performance.now()` and records in `finally`, so a failed
render still contributes a sample.

---

## 7. `PinCodeLensProvider`

```typescript
export class PinCodeLensProvider
  implements vscode.CodeLensProvider, vscode.Disposable
{
  readonly onDidChangeCodeLenses: vscode.Event<void>;

  constructor(deps: { pinManager: PinManager; config: Config });

  refresh(force?: boolean): void;
  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[];
  dispose(): void;
}
```

| Contract | Detail |
| :--- | :--- |
| Returns at most one lens | For the active editor's line only |
| Returns `[]` | When the document is not the active editor's, or `showCodeLens` is false |
| Horizontal guard | `refresh()` is a no-op when the active line and its pinned state are unchanged since the last call |
| `refresh(true)` | Forces invalidation; used on editor switches and setting changes |
| Command | `pinpoint.togglePin` with `[uriString, line]` |
| Title | `$(pin) Pin line` or `$(pinned) Unpin line` depending on state |

---

## 8. `PinTreeDataProvider`

```typescript
export type PinNode =
  | { kind: 'folder'; folderUri: string; name: string }
  | { kind: 'file'; folderUri: string; uri: string }
  | { kind: 'pin'; folderUri: string; pinId: string; fileUri: string };

export class PinTreeDataProvider
  implements vscode.TreeDataProvider<PinNode>, vscode.Disposable
{
  readonly onDidChangeTreeData: vscode.Event<PinNode | undefined>;

  constructor(deps: {
    pinManager: PinManager;
    folders: readonly vscode.WorkspaceFolder[];
    extensionUri: vscode.Uri;
    scheduler: RenderScheduler;
    logger: Logger;
  });

  attachView(view: vscode.TreeView<PinNode>): void;
  setFolders(folders: readonly vscode.WorkspaceFolder[]): void;
  getChildren(element?: PinNode): PinNode[];
  getTreeItem(node: PinNode): vscode.TreeItem;
  getParent(node: PinNode): PinNode | undefined;
  getNodeForPin(pinId: string): PinItemNode | undefined;

  refreshAll(): void;
  refreshFile(uri: string): void;
  dispose(): void;
}
```

| Contract | Detail |
| :--- | :--- |
| `getChildren` | Pure function of the `PinManager` snapshot; no I/O, no `await` |
| `getTreeItem` | Reads the live snapshot for the node's identity key, so a cached node never shows stale lines |
| `getParent` | Required for `treeView.reveal`; reconstructs the parent chain from the snapshot |
| `getNodeForPin` | Identity node for `treeView.reveal` after a jump |
| `setFolders` | Replaces the folder set after `onDidChangeWorkspaceFolders` and forces a root rebuild |
| `refreshFile` | Fires `onDidChangeTreeData` with the **cached** node object; VS Code matches refreshes by object reference, and a node that was never returned cannot be refreshed |
| `refreshAll` | Drops the node cache and fires `undefined`; stable `TreeItem.id` values preserve expansion |
| `attachView` | Owns `view.badge` and `view.description` for the active profile |
| Coalescing | Pin events accumulate dirty URIs and drain in one `RenderScheduler` tree-lane callback |
| Identity | Folder by URI, file by URI, pin by id |

---

## 9. `GitBranchResolver`

```typescript
export interface BranchResolution {
  branch: string;
  reason: 'ok' | 'no-git' | 'bad-gitfile' | 'unsupported'
        | 'unparseable-head' | 'invalid-name' | 'read-error';
  gitDir?: vscode.Uri;
}

export interface BranchChange {
  folderUri: string;
  branch: string;
  previous: string;
}

export class GitBranchResolver implements vscode.Disposable {
  readonly onDidChangeBranch: vscode.Event<BranchChange>;

  constructor(deps: {
    logger: Logger;
    folders?: readonly vscode.WorkspaceFolder[];
    clock?: () => number;
    debounceMs?: number;
    staleMs?: number;
    watch?: boolean;
    resolve?: (folder: vscode.WorkspaceFolder, logger: Logger) => Promise<BranchResolution>;
  });

  getBranch(folderUri: string): string;   // cached, 'default' when unknown
  isPending(folderUri: string): boolean;  // inside the checkout debounce/resolution window
  resolveFolder(folder: vscode.WorkspaceFolder, force?: boolean): Promise<BranchResolution>;
  resolveAll(): Promise<void>;
  ensureFresh(folder: vscode.WorkspaceFolder): Promise<void>;  // re-resolve only when stale
  dispose(): void;
}
```

### 9.1 Pure helpers

```typescript
export interface ParsedHead {
  branch: string;                        // 'detached' for a SHA
  kind: 'branch' | 'detached';
  sha?: string;                          // full SHA when detached
}

export function parseHead(raw: string): ParsedHead | undefined;

export function isValidBranchName(name: string): boolean;

export function normalizeBranchName(name: string): string | undefined;

export function resolveGitDir(base: vscode.Uri, pointer: string): vscode.Uri | undefined;
```

| Function | Postcondition |
| :--- | :--- |
| `parseHead` | `undefined` for an unparseable value; `{ branch: 'detached', kind: 'detached', sha }` for a 40- or 64-character hex SHA |
| `isValidBranchName` | Non-empty after trimming, ≤ 200 chars, no C0 control characters or DEL; case preserved |
| `normalizeBranchName` | The trimmed name when valid, `undefined` otherwise |
| `resolveGitDir` | Normalizes `\` to `/`, resolves `.` and `..`, rejects paths over 1024 chars, more than 12 `..` segments, or a `..` that would escape the root |

These are the whole reason the module can be tested on all three platforms without a Git install.

### 9.2 Caching contract

| Rule | Detail |
| :--- | :--- |
| Cache hit | Returns the cached branch; never re-reads on `getBranch` |
| `force` | Bypasses the cache for one resolution; default `true` matches the explicit calls |
| Emit | Only when `branch !== previous`, after the cache is updated |
| Failure policy | Transient read failure keeps the previous branch and does not emit ([branch isolation §5](../architecture/branch-isolation.md#5-failure-classification)) |
| Pending | `isPending` is true from a HEAD watcher event until the debounced resolution finishes, so the line tracker can ignore checkout reloads |
| Disposal | All watchers, the debounce timer, and the folder/focus/editor listeners |

### 9.3 `FileSystemWatch` and `uriUtils`

```typescript
export class FileSystemWatch implements vscode.Disposable {
  constructor(deps: {
    pinManager: PinManager;
    logger: Logger;
    reconcile: (document: vscode.TextDocument) => void;
  });
  applyRenames(renames: readonly UriRename[]): void;
  reconcileOpenDocuments(uris: readonly string[]): void;
  dispose(): void;
}

export interface UriRename { from: string; to: string }
export function isUriWithin(uri: string, base: string): boolean;
export function remapUri(uri: string, renames: readonly UriRename[]): string | undefined;
```

| Event | Response |
| :--- | :--- |
| `onDidRenameFiles` | `PinManager.applyRenames`, then reconcile any open affected document |
| `onDidDeleteFiles` | `PinManager.markMissing`, keeping the record |
| `onDidCreateFiles` | `PinManager.clearMissing` for a restored path, then reconcile |

`isUriWithin` and `remapUri` compare full `Uri.toString()` values (scheme, authority and
percent-encoded path) so remote and virtual schemes survive. `remapUri` treats an exact match as a
file rename and a path beneath `from` as a directory rename, keeping the suffix; it also remaps a
workspace-folder key when the folder itself is renamed ([internal API §3](internal-api.md#3-pinmanager)).

---

## 10. Commands Module

```typescript
export interface CommandDeps {
  pinManager: PinManager;
  logger: Logger;
  tree?: PinTreeDataProvider;
  treeView?: vscode.TreeView<PinNode>;
  decorations?: DecorationController;
  branch?: GitBranchResolver;
  lineTracker?: LineTracker;
}

export function registerCommands(deps: CommandDeps): vscode.Disposable[];
```

`tree`, `treeView`, `decorations`, `branch` and `lineTracker` are optional only so command tests can
construct the module without the sidebar or the branch layer; the extension always supplies them.
`branch` lets `pinpoint.togglePin` refresh a stale branch before creating a pin and lets
`pinpoint.refresh` re-resolve every folder and reconcile open documents.

`registerCommands` returns disposables rather than pushing them into `context.subscriptions` itself, so
the wiring stays in `extension.ts` and the module can be constructed in tests with fakes.

Besides the command registrations, the module exports the pure helpers its tests use:
`parseToggleArgs`, `formatBytes`, `refusalNotification`, `profilePins`, `activeBranches`,
`emptyProfileMessage`, `toQuickPickItem`, `pinOnCursorLine`, `validateNote`, `pinIdFrom`, `uriFrom`,
and `registerContextKeys` for the `pinpoint.readOnly` / `pinpoint.hasPins` context keys.

Each command body follows the same shape:

```
try {
  validate args -> resolve target -> call one PinManager method
  if (!result.ok) notify(result.reason)
} catch (error) {
  logger.error('command <id> failed', error)
}
```

---

## 11. Event Contracts and Ordering

| Event | Payload | Emitted when | Ordering |
| :--- | :--- | :--- | :--- |
| `PinManager.onDidChangePins` | `PinChangeEvent` | After mutation, before flush | Exactly one per `applyUpdates` batch, rename or delete |
| `ConfigStore.onDidChange` | `readonly (keyof Config)[]` | After a re-read that changed at least one value | Before the controller that reacts to it runs |
| `GitBranchResolver.onDidChangeBranch` | `BranchChange` | After the cache is updated, before `PinManager` reacts | One per actual change |
| `PinCodeLensProvider.onDidChangeCodeLenses` | `void` | On line change, pin change on the active line, config change | After the state it describes |
| `PinTreeDataProvider.onDidChangeTreeData` | `PinNode \| undefined` | Coalesced on the tree lane | After the pin snapshot is final |

The chain for a branch switch is:

```
GitBranchResolver emits -> extension.applyBranch -> PinManager.setActiveBranch
  -> PinManager emits bulk -> DecorationController + PinTreeDataProvider + PinCodeLensProvider
  -> FileSystemWatch.reconcileOpenDocuments -> LineTracker.reconcileDocument
```

The chain for a file rename is:

```
workspace.onDidRenameFiles -> FileSystemWatch.applyRenames -> PinManager.applyRenames
  -> onDidChangePins(moved) -> reconcile open documents -> LineTracker.reconcileDocument
```

The chain for a file delete is shorter: `onDidDeleteFiles` sets status only and does not reconcile,
because the document is no longer open. A later `onDidCreateFiles` for the same path clears
`missing-file` and reconciles.

`PinManager` must be subscribed to `onDidChangeBranch` before the resolver starts watching, or the
first switch is missed. That ordering is enforced in `activate()` ([overview §4](../architecture/overview.md#4-activation-and-lifecycle)).

---

## 12. Error Handling Contract

| Layer | Rule |
| :--- | :--- |
| Event handlers | Wrap in `guard()`. Log with the event name and URI. Never rethrow |
| Pure functions | May throw on invalid input; callers validate before calling |
| `PinManager` mutations | Return `Result`; do not throw for expected refusals |
| Persistence | Catch and log; report `ok: false` to the originating command only |
| Renderers | Catch per editor; a failure in one editor must not stop the others |
| `deactivate` | Best-effort; a failure while flushing is logged, never thrown |

`guard` signature:

```typescript
export function guard(
  label: string,
  logger: Logger,
  fn: (...args: unknown[]) => void,
): (...args: unknown[]) => void;
```

---

## 13. Disposal Order

`deactivate()` runs three steps itself, then VS Code disposes `context.subscriptions`:

```
deactivate():
1. scheduler.flushNow()            // run pending decoration, tree and CodeLens callbacks
2. branchResolver.dispose()        // stop emitting into a half-disposed system
3. await pinManager.flush()        // final write
```

```
VS Code then disposes context.subscriptions in registration order:
4. output channel logger, ConfigStore
5. PinManager, GitBranchResolver (already disposed), the folder and branch listeners, LineTracker,
   FileSystemWatch, RenderScheduler, DecorationController, PinCodeLensProvider, PinTreeDataProvider,
   the tree view, the CodeLens registration, the selection/editor/pin/config/window listeners
6. commands and context keys
```

Flushing before disposing is what prevents the last edit before window close from being lost. Disposing
the resolver before `PinManager` flushes prevents a late branch event from mutating a manager that is
already torn down.

---

## 14. Testing Seams

| Seam | Injected by | Enables |
| :--- | :--- | :--- |
| `clock` | `PinManager` | Deterministic timestamps |
| `idFactory` | `PinManager` | Stable ids in snapshots |
| `storage` | `PinManager` | An in-memory `Memento` fake |
| Pure mapping functions | `LineTracker` | LT-00…LT-15 without an editor for the arithmetic cases |
| `parseHead`, `resolveGitDir`, `isValidBranchName` | `GitBranchResolver` | BR-03, BR-05…BR-09 without a repository |
| Injected `resolve`, `clock`, `watch: false` | `GitBranchResolver` | BR-02, BR-08, BR-10–BR-12 without a watcher |
| `applyRenames`, `markMissing`, `clearMissing` | `PinManager` | FS-01, FS-02 without a file system |
| `isUriWithin`, `remapUri` | `uriUtils` | Rename mapping without a file system |
| `CommandDeps` | `registerCommands` | Command tests with fake manager and view |

The integration tests use a real Extension Development Host; the unit tests use these seams. The split
is defined in [testing](../development/testing.md) (documentation Phase 6).

---

## 15. Stability

| Change | Requirement |
| :--- | :--- |
| Adding a member | Update this document; no test changes required |
| Changing a signature | Update this document **and** every caller in the same PR |
| Changing ownership rules (§1) | Requires an ADR; this is the design, not an implementation detail |
| Changing an event payload | Update [overview §2](../architecture/overview.md#2-component-map) and every subscriber |
