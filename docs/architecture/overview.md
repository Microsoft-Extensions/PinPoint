# Architecture Overview

**Purpose:** The map of PinPoint's components — what each owns, what it listens to, what it emits,
and the order in which they start.
**Audience:** Contributor.
**Source of truth:** this document for structure; `src/extension.ts` for wiring.
**Status:** implemented for the core engine, visual layer, sidebar, commands and branch layer —
`PinManager`, persistence, `LineTracker`, `ConfigStore`, `DecorationController`,
`PinCodeLensProvider`, `PinTreeDataProvider`, `GitBranchResolver`, `FileSystemWatch`, and all six
commands exist under `src/`.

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
        CMD["Command registry<br/>togglePin, jumpTo"]
        PM["PinManager<br/>sole writer of pin state"]
        LT["LineTracker<br/>delta engine"]
        DC["DecorationController<br/>gutter, highlight, note"]
        CLP["PinCodeLensProvider"]
        TDP["PinTreeDataProvider"]
        GBR["GitBranchResolver"]
    end

    ACT --> PM
    ACT --> LT
    ACT --> DC
    ACT --> CLP
    ACT --> TDP
    ACT --> GBR
    ACT --> CMD

    CMD --> PM
    ED -- "onDidChangeTextDocument" --> LT
    LT -- "applyDelta()" --> PM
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
    ED -- "onDidChangeTextEditorSelection" --> CLP
    ED -- "onDidChangeTextEditorSelection" --> DC
    CFG -- "onDidChangeConfiguration" --> DC
```

### Component table

| Component | Planned source | Responsibility | Consumes | Emits |
| :--- | :--- | :--- | :--- | :--- |
| **Activation entry** | `src/extension.ts` | Constructs everything in dependency order, registers `context.subscriptions`, owns teardown. Contains no pin logic. | `activate()`, `deactivate()` | — |
| **`PinManager`** | `src/pinManager.ts` | The only module allowed to mutate pins. Holds the in-memory registry, applies deltas, assigns statuses, schedules persistence, and announces changes. | Command requests, `LineTracker.applyDelta()`, `GitBranchResolver` branch changes, file rename/delete events | `onDidChangePins: Event<PinChangeEvent>` |
| **`LineTracker`** | `src/lineTracker.ts` | Converts a `TextDocumentChangeEvent` into per-pin movement instructions. Owns delta arithmetic and orphan decisions; does not own pin objects. | `workspace.onDidChangeTextDocument` | `applyDelta()` calls into `PinManager` |
| **`DecorationController`** | `src/decorationController.ts` | Creates and disposes decoration types; renders gutter icons, highlights, and notes for visible editors, batched by a debounce. | `PinManager.onDidChangePins`, `onDidChangeActiveTextEditor`, `onDidChangeVisibleTextEditors`, `onDidChangeTextEditorSelection`, `onDidChangeConfiguration` | Editor decoration updates |
| **`PinCodeLensProvider`** | `src/pinCodeLensProvider.ts` | Renders one clickable lens above the active line; invalidates when the selection moves. | `onDidChangeTextEditorSelection`, `onDidChangeActiveTextEditor`, `PinManager.onDidChangePins` | `onDidChangeCodeLenses` |
| **`PinTreeDataProvider`** | `src/pinTreeDataProvider.ts` | Supplies the activity-bar tree: `folder → file → pin`, with status icons and hover previews. | `PinManager.onDidChangePins`, `onDidChangeWorkspaceFolders` | `onDidChangeTreeData` |
| **`GitBranchResolver`** | `src/gitBranchResolver.ts` | Resolves each workspace folder's current branch from `.git/HEAD`, watches for changes, falls back to `default`. | `.git/HEAD` file watcher, `onDidChangeWorkspaceFolders`, window focus | `onDidChangeBranch: Event<{ folderUri, branch }>` |
| **`FileSystemWatch`** | `src/fileSystemWatch.ts` | Rewrites pins on rename, marks them `missing-file` on delete, and clears that status when a file returns. | `onDidRenameFiles`, `onDidDeleteFiles`, `onDidCreateFiles` | `PinManager` calls |
| **Command registry** | `src/commands/index.ts` | Thin adapters: read the active editor or tree selection, call `PinManager`, delegate reveal to VS Code. | `pinpoint.togglePin`, `pinpoint.jumpTo`, `pinpoint.setNote`, `pinpoint.removePin`, `pinpoint.revealFile`, `pinpoint.refresh` | Commands registered on `context.subscriptions` |

### Deliberate omissions

| Not a component | Why |
| :--- | :--- |
| A separate persistence layer | One consumer, one producer. A `PersistenceService` would add an interface and an ordering problem without isolating anything. Persistence is a private method pair on `PinManager`. |
| An event bus | Three listeners, all known at activation. `EventEmitter` on `PinManager` is sufficient. |
| A parser for `.git` beyond `HEAD` | PinPoint needs a branch name, not repository state. Reading `config` or refs would expand the security surface described in [SECURITY.md](../../SECURITY.md). |

---

## 3. Data Flow

**Rule: `PinManager` is the only writer.** Other modules receive immutable pin snapshots and ask for
changes; they never mutate a `Pin` object or write to the Memento.

```
edit ──▶ LineTracker.delta ──▶ PinManager.applyDelta ──▶ onDidChangePins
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
    CMD->>PM: createPin(uri, line 42, textPreview)
    PM->>M: schedule flush
    PM-->>DC: onDidChangePins(added, uri)
    DC->>DC: debounce 75 ms
    DC->>ED: gutter icon + line highlight

    U->>ED: paste 10 lines above line 10
    ED-->>LT: onDidChangeTextDocument (change range 10..10)
    LT->>LT: delta = +10 for uri
    LT->>PM: applyDelta(uri, shifts, batchId)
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
    participant PM as PinManager
    participant DC as DecorationController
    participant TDP as PinTreeDataProvider

    GBR->>GBR: .git/HEAD changed -> resolve branch
    GBR-->>PM: onDidChangeBranch(folderUri, "feature/auth")
    PM->>PM: switch active bucket for folderUri
    PM-->>DC: onDidChangePins(bulk, folderUri)
    PM-->>TDP: onDidChangePins(bulk, folderUri)
    DC->>DC: clear decorations, redraw from new bucket
```

A branch change is a **bulk** change: every decoration in that folder is invalidated at once, because
the visible pin set is replaced rather than edited.

---

## 4. Activation and Lifecycle

`activate()` runs in this order. The sequence is a dependency order, not a preference: each step
depends on every step above it.

1. **Create the output channel** `PinPoint` for diagnostics.
2. **Load persisted state** — one Memento read of `pinpoint.state`, then validate and migrate
   ([data model §4](data-model.md#4-migrations)). A corrupt blob is backed up, never silently
   dropped.
3. **Resolve initial branches** for every workspace folder through `GitBranchResolver`, before any
   pin is loaded into memory, so pins land in the correct bucket.
4. **Construct `PinManager`** with the loaded state and the resolved folder branches.
5. **Construct `LineTracker`** and subscribe it to document changes.
6. **Construct `DecorationController`**, register its decoration types, and render once for currently
   visible editors.
7. **Register the tree view** via `createTreeView`, keeping the returned view disposable.
8. **Register the CodeLens provider** for language selector `*`, and keep its disposable.
9. **Register commands** (`pinpoint.togglePin`, `pinpoint.jumpTo`, `pinpoint.setNote`,
   `pinpoint.removePin`, `pinpoint.revealFile`, `pinpoint.refresh`) and their keybindings.
10. **Register remaining listeners** — file rename, file delete, workspace folder changes,
    configuration changes, and the `GitBranchResolver` branch event.
11. **Push every disposable into `context.subscriptions`.**

`deactivate()` must:

1. **Flush pending writes synchronously** — a debounced persistence timer is cancelled and the final
   state written, otherwise the last edit before window close is lost.
2. Dispose the tree view, CodeLens provider, decoration types, watchers, and output channel.

### Activation trigger

Planned `activationEvents`: `onStartupFinished` plus the tree view's own activation. Decorations
cannot be restored lazily without a visible window of "pins appear late", so startup activation is
the honest choice. Recorded in [`reference/contributions.md`](../reference/contributions.md) when the
manifest exists.

---

## 5. Failure Containment

The extension host is shared with every other extension. A throw inside a `onDidChangeTextDocument`
handler can break unrelated extensions, so:

- **Every event handler is wrapped.** A failure is caught, written to the `PinPoint` output channel
  with the event name and affected URI, and swallowed. The handler never rethrows.
- **Degrade, do not disable.** If branch resolution fails, the folder uses the `default` profile. If
  a file is unreadable, its pins become `missing-file`. Neither condition stops the rest.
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
| A new command | `src/commands/` and the manifest | [commands.md](../reference/commands.md) |

No change is complete without the corresponding document update; see
[contributing](../development/contributing.md).
