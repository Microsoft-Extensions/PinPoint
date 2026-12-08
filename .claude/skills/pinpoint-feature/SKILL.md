---
name: pinpoint-feature
description: End-to-end workflow for a PinPoint feature or bug fix - branch from development, read the spec and decision log, write an ID'd test first, make the smallest change, update docs and CHANGELOG, verify, and open a PR into development. Use at the start of any code change in this repository.
---

# PinPoint feature workflow

Follow the steps in order. Paths are relative to the repository root.

## 1. Branch

```bash
git switch development && git pull --ff-only
git switch -c feat/<topic>        # or fix/<topic>, docs/<topic>, chore/<topic>, p<N>-<NN>-<topic>
```

Never work on `main` or `development` directly.

## 2. Read before writing

- The spec for the area: `docs/architecture/<area>.md` or `docs/reference/<area>.md`.
- `docs/decisions/README.md`: is the question already decided? If your change alters an ownership rule,
  the persisted schema, a command or setting ID, the dependency policy, a visible default, or a supported
  platform, write an ADR first (skill `pinpoint-docs`).
- `docs/reference/internal-api.md` §1: only `PinManager` writes pins.

| You touch | Module | Spec |
| :--- | :--- | :--- |
| Line movement on edit | `src/lineTracker.ts` | `docs/architecture/line-tracking.md` |
| Pin state, persistence | `src/pinManager.ts` | `docs/architecture/data-model.md` |
| Branch detection | `src/gitBranchResolver.ts` | `docs/architecture/branch-isolation.md` |
| Gutter, highlight, CodeLens | `src/decorationController.ts`, `src/pinCodeLensProvider.ts`, `src/renderScheduler.ts` | `docs/architecture/visual-layer.md` |
| Sidebar | `src/pinTreeDataProvider.ts` | `docs/architecture/treeview.md` |
| Commands, settings | `src/commands/index.ts`, `src/config.ts`, `package.json` | skill `pinpoint-command-or-setting` |
| File rename/delete | `src/fileSystemWatch.ts` | `docs/architecture/branch-isolation.md` |

## 3. Test first

Pick the layer (skill `pinpoint-testing`): pure logic goes in `src/test/unit/`, anything with a document
or file goes in `src/test/suite/`. Reuse or extend a test ID from `docs/development/testing.md` §5; a bug
fix starts with a failing test.

## 4. Change

- The smallest change that passes. Reuse existing helpers (`uriUtils`, `Logger`, `guard()`, `Result`).
- Event handlers stay synchronous and are wrapped in `guard()`. No `console.log`, no `any` in exports,
  no `!` on API results, no new runtime dependency.
- One logical change per commit: `<type>(<scope>): <imperative summary>`, body explains why, with
  `Refs:` and `Docs:` trailers when relevant.

## 5. Docs and changelog

- Update the spec your change invalidates, in the same branch.
- User-visible change: add an entry under `## [Unreleased]` in `CHANGELOG.md`.

## 6. Verify

```bash
npm run compile && npm run lint && npm test
node scripts/check-docs.mjs
npx --yes markdownlint-cli2@0.13.0
```

All must pass. A test failing on one OS is a real bug; do not skip it.

## 7. Pull request

```bash
git push -u origin HEAD
gh pr create --base development --fill
```

Fill in `.github/PULL_REQUEST_TEMPLATE.md`: user-visible effect, test IDs covered, docs touched,
screenshots for any gutter, decoration, CodeLens, or sidebar change. Keep it under ~400 changed lines;
split refactors from behavior changes.
