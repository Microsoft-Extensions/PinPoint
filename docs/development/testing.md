# Testing

**Purpose:** Define what is tested, at which layer, with which fixture, and what a passing suite means.
**Audience:** Contributor.
**Source of truth:** this document for test definitions; each specification for the behavior being
verified.
**Status:** the line-tracking (`§5.1`), tree-view (`§5.5`), branch-resolution (`§5.3`) and file-system
(`§5.2`) matrices are implemented in `src/test/unit/` and `src/test/suite/`, together with persistence,
commands, configuration, theme and render-metrics tests. The remaining open items are the manual
visual check (`UI-07`), the strict 200-pin measurement, the phase demos, and the three-OS CI run.

Test IDs are stable. They are referenced from the roadmap and from pull requests, so renumbering a test
is the same kind of change as renaming a command: it must be announced.

---

## 1. Strategy

Three layers, each proving something the others cannot.

| Layer | Runs in | Proves | Cost |
| :--- | :--- | :--- | :--- |
| **Unit** | Plain Node, no VS Code | Arithmetic, parsing, selection rules, validation | Milliseconds |
| **Integration** | Extension Development Host | Real documents, real files, events, decorations, persistence | Seconds |
| **Manual** | A human with themed editors and remote targets | Appearance, contrast, perceived latency, platform quirks | Minutes |

The split follows the seams in [internal API §14](../reference/internal-api.md#14-testing-seams). The
rule: if a function imports no `vscode` value, it is a unit test, and it must not need an editor.

### 1.1 What each layer must not do

| Layer | Must not |
| :--- | :--- |
| Unit | Spin up VS Code, touch the file system, or depend on wall-clock time |
| Integration | Assert on exact pixel output or theme colours |
| Manual | Substitute for a deterministic test that could exist |

---

## 2. Harness and Layout

`@vscode/test-electron` launches a real VS Code with the extension installed from `out/`. Mocha is the
runner.

| Path | Contents |
| :--- | :--- |
| `src/test/runTest.ts` | Downloads/launches VS Code, passes the fixture root |
| `src/test/suite/index.ts` | Mocha setup, globs `suite/**/*.test.js` and `unit/**/*.test.js` |
| `src/test/suite/` | Integration tests (`lt`, `fs`, `br`, `ui`, `tv`, `commands`, `config`) |
| `src/test/unit/` | Pure tests, run by the same Mocha process but with no host dependency |
| `.vscode-test/` | Downloaded VS Code; gitignored |

Integration tests run inside the host, so they are `.js` in `out/test/` after compilation. Unit tests
are compiled the same way; keeping one pipeline avoids a second tsconfig. Fixture repositories are
built at runtime, in the OS temporary directory, and deleted afterwards ([§4](#4-fixtures)).

### 2.1 Running

```bash
npm run compile
npm test                  # all suites
npm test -- --grep LT-    # one group
```

On Linux without a display:

```bash
xvfb-run -a npm test
```

On a machine without network, `@vscode/test-electron` cannot download VS Code. Pre-seed
`.vscode-test/` once, or run unit tests only.

---

## 3. Determinism Rules

| Rule | Reason |
| :--- | :--- |
| Inject `clock` and `idFactory` into `PinManager` | Timestamps and ids appear in snapshots; `Date.now()` makes them unstable |
| Never `setTimeout` in a test to wait for a debounce | Use a fake timer or `flushNow()`; real waits are the main source of CI flakes |
| Wait for conditions, not durations | `await waitFor(() => condition, 2000)`; never `sleep(500)` |
| One temporary directory per test | `fs.mkdtemp(os.tmpdir() + '/pinpoint-')`, deleted in `afterEach` |
| No test depends on another's pins | Each test starts from a fresh workspace and a cleared `pinpoint.state` |
| No absolute paths in assertions | Compare `relativePath`, or normalize separators |
| Line endings are always `\n` | The host normalizes; asserting `\r\n` fails on Windows |

`waitFor` implementation contract: poll every 10 ms, reject with the last observed value after the
timeout, so a failure message contains state instead of just "timed out".

---

## 4. Fixtures

**Nothing under `.git` is committed.** Nested repositories in a fixture tree break clones, confuse
`git status`, and are dropped by some tooling.

Fixtures are built at runtime:

```typescript
async function makeRepo(root: string, branch: string): Promise<void> {
  await fs.mkdir(root, { recursive: true });
  // Minimal repo metadata: enough for the resolver, not a working Git install.
  await fs.mkdir(path.join(root, '.git'), { recursive: true });
  await fs.writeFile(path.join(root, '.git', 'HEAD'), `ref: refs/heads/${branch}\n`);
}
```

That is deliberate: the resolver reads exactly one file, so a real `git init` would add a dependency on
Git being installed in CI for no extra coverage. Where a real repository *is* required (branch
switching, worktrees), the test shells out to `git` and skips with a clear message when it is absent.

| Fixture | Built by | Used by |
| :--- | :--- | :--- |
| Repository on a branch | `makeRepo` + `HEAD` write | BR-01, BR-02 |
| Detached repository | `HEAD` containing a SHA | BR-03 |
| Worktree (`.git` is a file) | `git worktree add` | BR-05 |
| Submodule | `git submodule add`, or a hand-built `gitdir:` file | BR-06 |
| Non-Git folder | plain directory | BR-01, TV-01 |
| Long document | generated in memory | UI-08, LT performance guards |
| Duplicate lines | static text in the test | LT-10 |

The suites that back each ID are listed in §2 and in [internal API §14](../reference/internal-api.md#14-testing-seams).
The current tree has 19 test files and 152 test cases.

---

## 5. Test Matrix

Every ID below must exist. A phase is not done until its IDs pass in CI on all three platforms.

### 5.1 Line tracking — 14 tests

Detailed expected results are in [line tracking §11](../architecture/line-tracking.md#11-test-matrix).

| ID | Scenario | Layer |
| :--- | :--- | :--- |
| LT-00 | One event, three changes: assert pre-batch ranges and no overlap | Integration |
| LT-01 | Insert 10 lines above a pin on 42 | Unit |
| LT-02 | Delete the whole pinned line | Unit |
| LT-03 | Delete from end of the previous line to the pinned line's start | Unit |
| LT-04 | Undo LT-02 | Integration |
| LT-05 | Insert above plus delete below in one event | Unit |
| LT-06 | Cut a pinned line, paste 8 lines lower | Integration |
| LT-07 | Formatter re-wraps a block | Integration |
| LT-08 | Append characters to the pinned line | Integration |
| LT-09 | Replace the pinned line's text entirely | Integration |
| LT-10 | Two identical lines within the radius | Unit |
| LT-11 | Pinned text moved beyond the radius | Unit |
| LT-12 | Re-anchor target already occupied | Unit |
| LT-13 | Same batch delivered twice | Unit |

### 5.2 File system — 2 tests

Implemented in `src/test/suite/fileSystem.test.ts` (rename/delete cases) and
`src/test/unit/uriUtils.test.ts` (the pure mapping helpers).

| ID | Scenario | Expected | Layer |
| :--- | :--- | :--- | :--- |
| FS-01 | Rename a pinned file | `uri` and `relativePath` updated in every bucket of every folder; pin stays active; a directory rename rewrites every pin beneath it; a case-only rename is applied verbatim; a rename onto an occupied line demotes the colliding active pin to `orphaned` | Integration + Unit |
| FS-02 | Delete a pinned file | Status `missing-file`; the record and its line are retained; a directory delete marks every pin beneath it; a restored file returns to `orphaned` for reconciliation | Integration |

### 5.3 Branch resolution — 10 tests

Expected results are in [branch isolation §7](../architecture/branch-isolation.md#7-test-matrix).
Implemented in `src/test/suite/branchResolver.test.ts` and `src/test/unit/branchResolver.test.ts`.

| ID | Scenario | Layer |
| :--- | :--- | :--- |
| BR-01 | No `.git` | Integration |
| BR-02 | Normal branch, then `HEAD` rewrite emits one event | Integration |
| BR-03 | Detached HEAD → `detached` | Unit + Integration |
| BR-04 | Remote scheme; no `fs` import in the module | Integration |
| BR-05 | Worktree where `.git` is a file | Integration |
| BR-06 | Submodule | Integration |
| BR-07 | Relative `gitdir:` with `..` | Unit |
| BR-08 | Unreadable `HEAD` keeps the last branch | Integration |
| BR-09 | Slashes, unicode, trailing newline | Unit |
| BR-10 | Branch switch with an empty profile | Integration |

### 5.4 Visual layer — 9 tests

Implemented in `src/test/suite/codeLens.test.ts`, `src/test/suite/decoration.test.ts`,
`src/test/unit/decorationController.test.ts`, `src/test/unit/renderScheduler.test.ts` and
`src/test/unit/theme.test.ts`.

| ID | Scenario | Layer |
| :--- | :--- | :--- |
| UI-01 | Cursor moves to a new line; one lens follows | Integration |
| UI-02 | Horizontal movement does not refresh the lens | Integration |
| UI-03 | Pin appears after the debounce | Integration |
| UI-04 | Deleting the line switches to the orphaned icon | Integration |
| UI-05 | `decorationStyle: none` clears all decorations | Unit + Integration |
| UI-06 | `showCodeLens: false` returns no lenses | Integration |
| UI-07 | Light, dark, and high-contrast legibility | **Manual** (with a source-guard unit test) |
| UI-08 | 40 rapid keystrokes produce one render | Unit |
| UI-09 | Assets resolve through `extensionUri` on a remote target | Unit |
| UI-10 | Note renders at the end of the line | **Manual** (decorations cannot be read back through the API) |

### 5.5 Tree view — 9 tests

Implemented in `src/test/suite/treeView.test.ts`.

| ID | Scenario | Layer |
| :--- | :--- | :--- |
| TV-01 | Multi-root with different branches | Integration |
| TV-02 | Single folder hides the folder level | Unit |
| TV-03 | Deleted file still listed, marked missing | Integration |
| TV-04 | Deleted line still listed, marked orphaned | Integration |
| TV-05 | Continuous typing does not churn the tree | Integration |
| TV-06 | Clicking a pin opens non-preview and centers the line | Integration |
| TV-07 | Badge hides at zero and shows the count | Integration |
| TV-08 | Branch switch updates the tree without losing expansion | Integration |
| TV-09 | A note containing a command link is escaped | Unit |
| TV-10 | A row for a pin removed before refresh offers no actions | Integration |

### 5.6 Out of matrix

These suites back no single ID but guard behavior the matrix does not name:

| Suite | Guards |
| :--- | :--- |
| `src/test/suite/persistence.test.ts` | Debounced flush, round-trip, quarantine, read-only, retained folders, storage budget |
| `src/test/suite/commands.test.ts` | Argument parsing, notification text, quick-pick shape, registration without an editor |
| `src/test/suite/config.test.ts` | Defaults, clamping, fallbacks, live re-read |
| `src/test/suite/pinManager.test.ts` | CRUD, one-pin-per-line, frozen snapshots, one event per batch, branch buckets |
| `src/test/suite/ltGuards.test.ts` | One `applyUpdates` per batch, stale versions, overlap fallback |
| `src/test/unit/renderMetrics.test.ts` | Nearest-rank percentile and once-per-streak logging |
| `src/test/suite/smoke.test.ts` | Activation with an empty registry; `guard()` swallows a throw |

---

## 6. Coverage

| Scope | Target | Rationale |
| :--- | :--- | :--- |
| `lineTracker` pure functions | **100% branch** | Every case in the mapping table is a distinct user-visible outcome |
| `pinManager` | ≥ 90% statements | Persistence paths are the ones that lose data |
| `gitBranchResolver` pure helpers | 100% branch | Small, total functions |
| Everything else | ≥ 80% statements | Floor, not a goal |

Coverage is reported in CI but does not fail the build below the floor except for the two 100% targets.
Chasing a percentage with assertion-free tests is worse than a lower number with real ones.

Not counted: `extension.ts` wiring, generated `out/`, and test files themselves.

---

## 7. Manual QA Checklist

Run before a release, in a real window (not the development host) with the packaged `.vsix`.

**Themes and appearance**

- [ ] Pins are visible in Default Dark, Default Light, and Default High Contrast
- [ ] Notes are readable in all three
- [ ] Orphaned and missing pins are distinguishable by shape, not only colour

**Core flow**

- [ ] Pin from keybinding, CodeLens, gutter hover, and palette
- [ ] Toggle removes; a second toggle on an occupied line creates
- [ ] Jump from the tree opens non-preview and centers
- [ ] Jump-picker lists all pins in the profile, sorted
- [ ] Set a note, edit it, clear it
- [ ] Reload the window; pins, notes, and positions persist

**Editing**

- [ ] Insert and delete lines above a pin
- [ ] Delete the pinned line; undo; pin returns
- [ ] Cut and paste a block within the radius
- [ ] Format the document; no pins orphan unexpectedly
- [ ] Rename a pinned file; pins follow
- [ ] Delete a pinned file; pins remain marked missing

**Branches and workspaces**

- [ ] Switch branches; profile changes within ~500 ms
- [ ] Detached checkout uses `detached`
- [ ] Non-Git folder works under `default`
- [ ] Worktree resolves its own branch
- [ ] Multi-root: two folders, two branches, both listed correctly

**Quiet modes and limits**

- [ ] `showCodeLens: false` removes the lens row only
- [ ] `decorationStyle: gutter` keeps icons, drops highlights
- [ ] `decorationStyle: none` leaves the tree working
- [ ] Very large file (≥ 50k lines) does not stall typing

**Platform**

- [ ] Remote-SSH window resolves the remote branch
- [ ] `vscode.dev` does not offer the extension (expected)

Read-only mode and the storage ceiling are covered by unit tests with a fake Memento; they are not
practical to trigger manually.

---

## 8. CI

```yaml
name: ci-implementation
on: [push, pull_request]

permissions:
  contents: read

jobs:
  lint:
    name: ESLint
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run lint

  test:
    name: Test (${{ matrix.os }})
    strategy:
      fail-fast: false
      matrix:
        # Ubuntu only on feature PRs and dev; all three OSes for anything bound for main (releases).
        os: ${{ fromJSON((github.base_ref == 'main' || github.ref == 'refs/heads/main') && '["ubuntu-latest","windows-latest","macos-latest"]' || '["ubuntu-latest"]') }}
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run compile
      - name: Test (Linux)
        if: runner.os == 'Linux'
        run: xvfb-run -a npm test
      - name: Test (Windows/macOS)
        if: runner.os != 'Linux'
        run: npm test

  docs:
    name: Docs
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 22
      - run: node scripts/check-docs.mjs
      - run: npx --yes markdownlint-cli2@0.13.0
```

| Decision | Reason |
| :--- | :--- |
| Three operating systems for `main` | Path separators, file watching, and case sensitivity differ; BR-05 fails only on Windows if the URI normalization is wrong. Feature PRs and `dev` run Ubuntu only for fast feedback; the release PR into `main` runs all three, so a platform bug blocks the release, not every PR |
| `fail-fast: false` | One platform's quirk must not hide the others |
| `npm ci` | Reproducible; `npm install` can mutate the lockfile |
| Lint in its own job on Linux | It does not depend on the OS matrix, and running it once shortens feedback |
| No cache of `.vscode-test` initially | The download is fast enough; caching it is an optimization for later |
| Docs in their own job | Documentation checks must not be able to fail the test matrix, or vice versa |

The same workflow also runs a SonarQube Cloud scan and a Semgrep scan; both are quality jobs that do
not gate the test matrix. The full file is
[`ci-implementation.yaml`](../../.github/workflows/ci-implementation.yaml).

---

## 9. What Is Not Automated

| Area | Why | Covered by |
| :--- | :--- | :--- |
| Colour contrast | Requires rendering and human judgment | Manual QA |
| Perceived latency | Depends on the machine | Perf budget logging; manual |
| Marketplace listing | Outside the extension | Release checklist |
| Remote-SSH end to end | Requires infrastructure | Manual, per release |
| Actual browser behavior | Web is unsupported | — |

When a manual item fails twice in a row, it becomes an automated test or it leaves the checklist. A
manual step nobody performs is worse than no step.

## 10. Manual QA Log

Record every manual item with its date, build, environment and result. `UI-07` is the visual-layer
manual item; the remaining rows are the release checklist tracked in §7.

| Date | Build | Item | Environment | Result | Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-12-06 | Source, Extension Development Host | UI-07 — light, dark and high-contrast legibility | Windows 11 | **Pending** | Needs a real-window pass over Default Light, Default Dark and Default High Contrast; source guard confirms no literal colours outside assets |
| 2026-12-06 | Source, Extension Development Host | Phase 3 demo — remove a pin in a closed file, note round-trip, escaped tooltip, expansion across typing | Windows 11 | **Pending** | Automated TV-01–TV-09 pass; the demo and the real-window expansion/selection check remain gate items |
| 2026-12-07 | Source | Phase 4 — rename a pinned file, delete it, switch branches | Windows 11 | **Automated (BR-01–BR-10, FS-01–FS-02)** | Automated suites pass; the interactive demo, one remote target and the three-OS CI run remain gate items |

The suite currently holds 152 test cases across 19 files. `npm run lint`, `npm run compile`,
`npm test` and `node scripts/check-docs.mjs` pass locally on the Windows source tree.
