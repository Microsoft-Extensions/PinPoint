---
name: pinpoint-release
description: Cut a PinPoint release to the Visual Studio Marketplace - semver bump rules, CHANGELOG, release branch from development, PR into main, and what the release workflow does after merge (package, publish the same .vsix, tag, GitHub release). Use when asked to release, publish, bump the version, or merge development into main.
---

# PinPoint release

Source of truth: `docs/development/release.md`. Only `main` publishes; every merge into `main` with a new
`version` in `package.json` ships to the Marketplace.

## Bump

| Change since the last release | Bump |
| :--- | :--- |
| Fixes, performance, refactors | patch |
| New command, setting, or setting value | minor |
| Storage schema major change, command renamed or removed, supported VS Code dropped | major |

## Steps

1. `development` is green on all three CI platforms.
2. Branch and bump:

   ```bash
   git switch development && git pull --ff-only
   git switch -c release/<x.y.z>
   npm version <patch|minor|major> --no-git-tag-version
   ```

3. In `CHANGELOG.md`, move `## [Unreleased]` entries under `## [x.y.z] - YYYY-MM-DD`. Same commit as
   the version bump: `build(release): x.y.z`.
4. Package and inspect:

   ```bash
   npm run compile && npx vsce package && npx vsce ls
   ```

   No `src/`, `.map`, or `node_modules/` entries; `media/*.svg` and `out/extension.js` present; well
   under 1 MB. Smoke-test the `.vsix` in a clean profile (`release.md` §3.3) and run the manual QA in
   `testing.md` §7.
5. PR `release/<x.y.z>` into `development`, merge, then PR `development` into `main` and merge it with
   a **merge commit** — never squash or rebase, or `main` gains commits `development` lacks and the next
   release PR conflicts.
6. After the merge, `.github/workflows/release.yaml` packages, publishes that exact `.vsix`, tags
   `v<x.y.z>`, and creates the GitHub release. It needs the `VSCE_PAT` secret, a real `publisher` in
   `package.json` (not `OWNER`), and approval on the `marketplace` environment.
7. Verify on the Marketplace (`release.md` §5). No back-merge is needed, because `main` only receives
   merge commits from `development` (hotfixes excepted, below).

## Hotfix

Branch `hotfix/<topic>` from `main`, fix with a patch bump, PR into `main`, then merge `main` back into
`development`.

## Never

- Reuse a version number or publish from a dirty tree.
- Put the PAT in a file or log.
- Treat `vsce unpublish` as a rollback; ship a patch that fails safe instead.
