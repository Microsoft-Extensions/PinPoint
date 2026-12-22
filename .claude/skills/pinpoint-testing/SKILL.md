---
name: pinpoint-testing
description: How to write, run, and debug PinPoint tests - choosing unit vs integration layer, test ID naming (LT-, FS-, BR-, UI-, TV-), runtime-built fixtures, injected clocks, and running the VS Code test host on macOS, Windows, and headless Linux. Use when adding a test, a test fails, or CI's test matrix is red.
---

# PinPoint tests

Source of truth: `docs/development/testing.md`.

## Pick the layer

| If the code under test… | Put the test in | Runs |
| :--- | :--- | :--- |
| imports no `vscode` value | `src/test/unit/<module>.test.ts` | plain Mocha, milliseconds |
| needs a document, editor, file, event, or persistence | `src/test/suite/<area>.test.ts` | real VS Code via `@vscode/test-electron` |
| is about appearance or contrast | manual QA, `testing.md` §7 | a human |

Both layers are compiled by the same `tsc` run and picked up by `src/test/suite/index.ts`.

## Naming

The test title starts with its stable ID: `it('LT-03 does not orphan a merged line', …)`. Reuse the
matrix IDs in `testing.md` §5; a new behavior gets the next free ID in its group and a row in that table.
Never renumber an existing ID.

## Determinism

- Inject `clock` and `idFactory` into `PinManager`; never `Date.now()` in assertions.
- Never `sleep` to wait out the debounce; drive the scheduler or await the event.
- Fixtures (including fake `.git` directories) are built at runtime in `os.tmpdir()` and removed after;
  never commit a `.git` directory.
- Paths: compare `Uri`s via `src/uriUtils.ts`, not strings. Windows failures are real bugs.

## Run

```bash
npm run compile
npm test                     # everything
npm test -- --grep LT-       # one group
xvfb-run -a npm test         # headless Linux
```

The first run downloads VS Code into `.vscode-test/` (gitignored); offline machines need it pre-seeded.

## Debug a failure

1. Re-run just its ID with `--grep`.
2. Run it twice; if it flips, look for wall-clock time or unawaited work.
3. If it fails only on one OS in CI, check path separators and case-insensitive file systems first.
