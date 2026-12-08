# Architecture Overview

**Purpose:** The map of PinPoint's components — what each owns, what it listens to, what it emits,
and the order in which they start.
**Audience:** Contributor.
**Source of truth:** this document for structure; `src/extension.ts` for wiring.
**Status:** implemented for the core engine, visual layer, sidebar, commands and branch layer —
`PinManager`, persistence, `LineTracker`, `ConfigStore`, `RenderScheduler`, `RenderMetrics`,
`DecorationController`, `PinCodeLensProvider`, `PinTreeDataProvider`, `GitBranchResolver`,
`FileSystemWatch`, `uriUtils`, and all seven commands exist under `src/`. The only open items are the
manual gate checks recorded in the [roadmap](../roadmap/implementation-plan.md).

This document is the entry point to the rest of the architecture set. Each component named here has a
dedicated document with its detailed contract:

| Area | Document |
| :--- | :--- |
| Pin record, storage schema, migrations, size budget | [Data model](data-model.md) |
| Line-delta math, orphan detection, re-anchoring | [Line tracking](line-tracking.md) |
| `.git/HEAD` resolution, worktrees, detached HEAD | [Branch isolation](branch-isolation.md) |
| Decorations, gutter assets, CodeLens, redraw budget | [Visual layer](visual-layer.md) |
| Sidebar tree, grouping, hover previews | [Tree view](treeview.md) |
| Command IDs, settings, manifest surface | [`reference/`](../reference/) |

---

## 1. Vision

**PinPoint** lets a developer mark a line and come back to it later, and guarantees the mark still
points at the same code after the file has been edited, reformatted, or cut and pasted. Pins are
kept in separate profiles per Git branch, so work on one branch never inherits another branch's
notes. It does all of this with no runtime dependencies, no network access, and no telemetry.

The design constraint that shapes everything below: **the pin registry must be the only mutable
state in the extension.** If two modules can change a pin, the line numbers will eventually
disagree with the decorations.

### Non-goals

These are deliberate exclusions, not missing features:

- **No runtime dependency.** `dependencies` stays empty. Branch detection reads `.git/HEAD` rather
  than depending on the built-in Git extension or `simple-git`. See
  [ADR-0001](../decisions/0001-zero-external-dependencies.md).
- **No network, no telemetry, no account.** Pins are workspace-local.
- **No webview UI.** Gutter, decorations, CodeLens, and the native tree view only.
- **No cross-machine sync.** `workspaceState` does not sync; see
  [known limitations](../guides/known-limitations.md).

---

## 2. Component Map

```mermaid
flowchart TB
    subgraph CORE["VS Code core"]
        ED["Text editors"]
        SIDE["Activity bar / tree view"]
        LENS["CodeLens slot"]
        MEMENTO["workspaceState Memento"]
        WFS["Workspace file system"]
        CFG["Configuration"]
    end

    subgraph EXT["PinPoint extension host"]
        ACT["extension.ts<br/>activate / deactivate"]
        CMD["Command registry<br/>togglePin, jumpTo, setNote, removePin, revealFile, refresh"]
        PM["PinManager<br/>sole writer of pin state"]
        LT["LineTracker<br/>delta engine"]
        DC["DecorationController<br/>gutter, highlight, note"]
        CLP["PinCodeLensProvider"]
        TDP["PinTreeDataProvider"]
        GBR["GitBranchResolver"]
        FSW["FileSystemWatch<br/>rename / delete / restore"]
    end

    ACT --> PM
    ACT --> LT
    ACT --> DC
    ACT --> CLP
    ACT --> TDP
    ACT --> GBR
    ACT --> FSW
    ACT --> CMD

    CMD --> PM
    ED -- "onDidChangeTextDocument" --> LT
    LT -- "applyUpdates()" --> PM
    PM -- "onDidChangePins" --> DC
    PM -- "onDidChangePins" --> TDP
    PM -- "onDidChangePins" --> CLP
    PM <--> MEMENTO
    DC -- "update decorations" --> ED
    CLP -- "invalidates" --> LENS
    LENS -- "pinpoint.togglePin" --> CMD
    TDP --> SIDE
    SIDE -- "pinpoint.jumpTo" --> CMD
    GBR -- "onDidChangeBranch" --> PM
    GBR -- "read .git/HEAD" --> WFS
    FSW -- "applyRenames / markMissing / clearMissing" --> PM
    FSW -- "reconcileDocument" --> LT
    ED -- "onDidChangeTextEditorSelection" --> CLP
    ED -- "onDidChangeTextEditorSelection" --> DC
    CFG -- "onDidChangeConfiguration" --> DC
    CFG -- "onDidChangeConfiguration" --> CLP
```

### Component table

| Component | Source | Responsibility | Consumes | Emits |
| :--- | :--- | :--- | :--- | :--- |
| **Activation entry** | `src/extension.ts` | Constructs everything in dependency order, registers `context.subscriptions`, owns teardown. Contains no pin logic. | `activate()`, `deactivate()` | `PinPointApi` (`getConfig`, `getPinCount`, `getBranch`) |
| **`PinManager`** | `src/pinManager.ts` | The only module allowed to mutate pins. Holds the in-memory registry, applies update batches, assigns statuses, schedules persistence, and announces changes. | Command requests, `LineTracker` update batches, `GitBranchResolver` branch changes, file rename/delete/restore calls | `onDidChangePins: Event<PinChangeEvent>` |
| **`LineTracker`** | `src/lineTracker.ts` | Converts a `TextDocumentChangeEvent` into per-pin movement instructions. Owns delta arithmetic, orphan decisions and reconciliation; does not own pin objects. Also re-anchors a document on demand after a branch switch or rename. | `workspace.onDidChangeTextDocument`, `reconcileDocument()` from `FileSystemWatch` | `applyUpdates()` calls into `PinManager` |
| **`ConfigStore`** | `src/config.ts` | Reads the four `pinpoint.*` settings, applies defaults and clamping, and exposes a live `Config` object plus a resource-scoped radius lookup. | `workspace.onDidChangeConfiguration` | `onDidChange(keys)` |
| **`RenderScheduler`** | `src/renderScheduler.ts` | Owns the decoration, tree and CodeLens lanes so redraws coalesce instead of stampeding. | Schedule calls from the controllers, `pinpoint.debounceMs` | Deferred callbacks |
| **`DecorationController`** | `src/decorationController.ts` | Creates and disposes decoration types; renders gutter icons, highlights, notes and the active-line hint for visible editors, batched by a debounce. Records render timings. | `PinManager.onDidChangePins`, `onDidChangeActiveTextEditor`, `onDidChangeVisibleTextEditors`, `onDidChangeTextEditorSelection`, `onDidChangeTextDocument` | Editor decoration updates; p95 through `RenderMetrics` |
| **`PinCodeLensProvider`** | `src/pinCodeLensProvider.ts` | Renders one clickable lens above the active line; invalidates when the selection moves. | `onDidChangeTextEditorSelection`, `onDidChangeActiveTextEditor`, `PinManager.onDidChangePins`, `pinpoint.showCodeLens` | `onDidChangeCodeLenses` |
| **`PinTreeDataProvider`** | `src/pinTreeDataProvider.ts` | Supplies the activity-bar tree: `folder → file → pin`, with status icons, tooltips, badge and branch description. | `PinManager.onDidChangePins`, `setFolders` after `onDidChangeWorkspaceFolders` | `onDidChangeTreeData` |
| **`GitBranchResolver`** | `src/gitBranchResolver.ts` | Resolves each workspace folder's current branch from `.git/HEAD`, watches for changes, falls back to `default`. | `.git` and `HEAD` file watchers, `onDidChangeWorkspaceFolders`, window focus, active editor staleness | `onDidChangeBranch: Event<{ folderUri, branch, previous }>` |
| **`FileSystemWatch`** | `src/fileSystemWatch.ts` | Rewrites pins on rename, marks them `missing-file` on delete, and clears that status when a file returns; then reconciles affected open documents. | `onDidRenameFiles`, `onDidDeleteFiles`, `onDidCreateFiles` | `PinManager` calls, `LineTracker.reconcileDocument` |
| **Command registry** | `src/commands/index.ts` | Thin adapters: read the active editor or tree selection, call `PinManager`, delegate reveal to VS Code. | `pinpoint.togglePin`, `pinpoint.jumpTo`, `pinpoint.setNote`, `pinpoint.removePin`, `pinpoint.revealFile`, `pinpoint.refresh` | Commands registered on `context.subscriptions`, `pinpoint.readOnly` / `pinpoint.hasPins` context keys |

### Deliberate omissions

| Not a component | Why |
| :--- | :--- |
| A separate persistence layer | One consumer, one producer. A `PersistenceService` would add an interface and an ordering problem without isolating anything. Persistence is a private method pair on `PinManager`. |
| An event bus | Every subscriber is a known module created at activation, so a direct `EventEmitter` on `PinManager` is sufficient. |
| A parser for `.git` beyond `HEAD` | PinPoint needs a branch name, not repository state. Reading `config` or refs would expand the security surface described in [SECURITY.md](../../SECURITY.md). |

---

## 3. Data Flow

**Rule: `PinManager` is the only writer.** Other modules receive immutable pin snapshots and ask for
changes; they never mutate a `Pin` object or write to the Memento.

```
edit ──▶ LineTracker.delta ──▶ PinManager.applyUpdates ──▶ onDidChangePins
                                                              ├──▶ DecorationController (debounced render)
                                                              ├──▶ PinTreeDataProvider (tree refresh)
                                                              └──▶ PinCodeLensProvider (lens refresh)
```

Why this matters: `onDidChangeTextDocument` fires for each keystroke batch. If the decoration layer
also computed deltas, the two computations would race and the gutter icon would drift from the
stored pin. One writer, one arithmetic implementation, one test suite.

### Sequence: pin created, then content inserted above it

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant CMD as Command registry
    participant PM as PinManager
    participant M as workspaceState
    participant LT as LineTracker
    participant DC as DecorationController
    participant ED as Editor

    U->>CMD: pinpoint.togglePin on line 42
    CMD->>PM: togglePin(uri, line 42, textPreview)
    PM->>M: schedule flush
    PM-->>DC: onDidChangePins(added, uri)
    DC->>DC: debounce 75 ms
    DC->>ED: gutter icon + line highlight

    U->>ED: paste 10 lines above line 10
    ED-->>LT: onDidChangeTextDocument (change range 10..10)
    LT->>LT: delta = +10 for uri, then reconcile textPreview
    LT->>PM: applyUpdates(uri, updates)
    PM->>PM: pin.line: 42 to 52
    PM->>M: schedule flush
    PM-->>DC: onDidChangePins(moved, uri)
    DC->>ED: icon redrawn on line 52
```

### Sequence: branch switch

```mermaid
sequenceDiagram
    autonumber
    participant GBR as GitBranchResolver
    participant ACT as extension.ts
    participant PM as PinManager
    participant LT as LineTracker
    participant DC as DecorationController
    participant TDP as PinTreeDataProvider

    GBR->>GBR: .git/HEAD changed -> debounce 250 ms -> resolve branch
    GBR-->>ACT: onDidChangeBranch(folderUri, "feature/auth")
    ACT->>PM: setActiveBranch(folderUri, "feature/auth")
    PM->>PM: switch active bucket for folderUri
    PM-->>DC: onDidChangePins(bulk, folderUri)
    PM-->>TDP: onDidChangePins(bulk, folderUri)
    DC->>DC: schedule render, redraw from new bucket
    ACT->>LT: reconcileDocument for each open document
```

A branch change is a **bulk** change: every decoration in that folder is invalidated at once, because
the visible pin set is replaced rather than edited.

---

## 4. Activation and Lifecycle

`activate()` runs in this order. The sequence is a dependency order, not a preference: each step
depends on every step above it.

1. **Create the output channel** `PinPoint` for diagnostics, and construct `ConfigStore` so the first
   render already has the user's settings.
2. **Construct `PinManager`** with every workspace folder. It reads `pinpoint.state` once, then
   validates and migrates it ([data model §4](data-model.md#4-migrations)); a corrupt blob is backed up,
   never silently dropped. Every folder starts under `default` until its branch resolves.
3. **Construct `RenderScheduler` and `GitBranchResolver`**, then the controllers
   (`DecorationController`, `PinCodeLensProvider`, `PinTreeDataProvider`) and the tree view.
4. **Construct `LineTracker` and `FileSystemWatch`**, then subscribe `PinManager` to
   `onDidChangeBranch` (before the resolver can emit) and register the folder, branch, selection,
   configuration and window-state listeners.
5. **Register commands** (`pinpoint.togglePin`, `pinpoint.jumpTo`, `pinpoint.setNote`,
   `pinpoint.removePin`, `pinpoint.revealFile`, `pinpoint.refresh`), their keybindings and the
   `pinpoint.readOnly` / `pinpoint.hasPins` context keys.
6. **Push every disposable into `context.subscriptions`.**
7. **Resolve the initial branch** for every workspace folder. Each resolution calls
   `PinManager.setActiveBranch`, then reconciles the open documents so the first render shows the
   right profile rather than `default`.
8. **Return the `PinPointApi`** (`getConfig`, `getPinCount`, `getBranch`) for tests and diagnostics.

`deactivate()` must:

1. **Flush pending renders** — `scheduler.flushNow()` runs decoration, tree and CodeLens callbacks
   while the drawing path is still valid.
2. **Dispose the branch resolver before the manager** — a late branch event must not mutate a
   half-disposed registry.
3. **Flush pending writes** — `await PinManager.flush()` writes the final state; VS Code then disposes
   `context.subscriptions` (the tree view, providers, watchers and output channel).

### Activation trigger

`activationEvents` is `["onStartupFinished"]`. Decorations cannot be restored lazily without a visible
window of "pins appear late", so startup activation is the honest choice
([contributions §1](../reference/contributions.md#1-identity-and-top-level-fields)).

---

## 5. Failure Containment

The extension host is shared with every other extension. A throw inside a `onDidChangeTextDocument`
handler can break unrelated extensions, so:

- **Every event handler is wrapped.** A failure is caught, written to the `PinPoint` output channel
  with the event name and affected URI, and swallowed. The handler never rethrows.
- **Degrade, do not disable.** If branch resolution fails, the folder keeps its last known profile (or
  uses `default` on a first read). If a file is deleted, its pins become `missing-file`. Neither
  condition stops the rest.
- **Never write on a read error.** A failed decode leaves stored data untouched rather than
  replacing it with an empty document.
- **No synchronous filesystem access on the drawing path.** Branch metadata is read asynchronously;
  decorations render from memory.

---

## 6. Where to change what

| To change… | Edit | Then update |
| :--- | :--- | :--- |
| How a pin moves when text changes | `src/lineTracker.ts` | [line-tracking.md](line-tracking.md), the matching `LT-*` tests |
| What is stored or how it is versioned | `src/pinManager.ts` (persistence) | [data-model.md](data-model.md), migration test |
| How a pin looks | `src/decorationController.ts` | [visual-layer.md](visual-layer.md) |
| What the sidebar shows | `src/pinTreeDataProvider.ts` | [treeview.md](treeview.md) |
| How a branch is detected | `src/gitBranchResolver.ts` | [branch-isolation.md](branch-isolation.md), `BR-*` tests |
| How a rename or delete is handled | `src/fileSystemWatch.ts`, `src/uriUtils.ts` | [data-model.md §6](data-model.md#6-folder-lifecycle), `FS-*` tests |
| A new command | `src/commands/` and the manifest | [commands.md](../reference/commands.md) |
| A new setting | `src/config.ts` and the manifest | [settings.md](../reference/settings.md) |

No change is complete without the corresponding document update; see
[contributing](../development/contributing.md).
