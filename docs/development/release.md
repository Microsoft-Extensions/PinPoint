# Release Process

**Purpose:** Turn a green `main` into a published, verified version, and know what to do when it is
wrong.
**Audience:** Contributor with publish rights.
**Source of truth:** this document for the process; `CHANGELOG.md` for what actually shipped.
**Status:** implemented — the package, source tree, tests and tooling exist. The first release is
prepared as version `1.0.0`; no version has been published yet. Marketplace publisher ID:
`ShivamParab`; extension identifier: `ShivamParab.pin-point-snippets`; Marketplace title:
`Pin Point Snippets` (DEC-031, DEC-032, DEC-033).

---

## 1. Versioning Policy

Semantic versioning, applied to the extension's user-visible contract:

| Change | Bump | Examples |
| :--- | :--- | :--- |
| Fix, performance, internal refactor | **Patch** | Orphan misdetection fixed; render budget improved |
| New command, setting, or setting value | **Minor** | `pinpoint.setNote`; a new `decorationStyle` option |
| Storage schema major change | **Major** | `version: "2.0.0"` in the persisted document |
| Command renamed or removed | **Major** | `pinpoint.togglePin` → something else |
| `engines.vscode` raised | **Minor** if support is added, **Major** if a supported version is dropped | — |

The storage schema and the command IDs are the two things users cannot adapt to silently. Everything
else can be announced in a changelog and absorbed.

`version` in `package.json` is the single source of the release number. `CHANGELOG.md` must gain a
matching heading in the same commit.

---

## 2. Pre-Release Checklist

Run in order. Do not skip 3 or 7.

1. **`dev` is green**, and the release PR into `main` passes on all three CI platforms (feature PRs run Ubuntu only). Releases reach `main` only by a pull request
   from `dev` (or `hotfix/*`); the merge runs `.github/workflows/release.yaml`, which runs lint and the
   test suite, packages, publishes the same `.vsix`, tags `v<version>` and creates the GitHub release. It publishes only when
   the `VSCE_PAT` secret is set on the `marketplace` environment and `publisher` is not `OWNER`, and
   skips a version that is already tagged. `VSCE_PAT` is exposed only to the publish steps, never to
   `npm ci`.
2. **Docs are current** — the behavior you are shipping matches its document. If the PR changed
   behavior, the doc changed in that PR.
3. **Manual QA** from [testing §7](testing.md#7-manual-qa-checklist) on a packaged build, not the
   development host.
4. **No runtime dependencies**: `npm ls --omit=dev` prints only the package itself.
5. **`engines.vscode`** matches `@types/vscode`'s minor.
6. **Version and changelog** bumped together:

   ```bash
   npm version patch --no-git-tag-version
   ```

   then edit `CHANGELOG.md`: move `Unreleased` entries under `## [x.y.z] - YYYY-MM-DD`.
7. **Package and inspect** (§3).
8. **Smoke-test the `.vsix`** in a clean profile (§3.3).
9. **Tag and publish** (§4).
10. **Verify from the Marketplace** (§5).

---

## 3. Packaging

```bash
npm run compile
npx vsce package
```

Produces `pin-point-snippets-<version>.vsix`.

### 3.1 `.vscodeignore`

```
.vscode/**
.github/**
.claude/**
.agents/**
.commandcode/**
src/**
docs/**
scripts/**
out/test/**
**/*.map
**/*.ts
node_modules/**
tsconfig.json
.eslintrc*
eslint.config.*
.markdownlint-cli2.jsonc
.vscode-test/**
AGENTS.md
CLAUDE.md
SECURITY.md
SUPPORT.md
CODE_OF_CONDUCT.md
.gitignore
```

| Pattern | Why |
| :--- | :--- |
| `src/**`, `**/*.ts` | Source ships only as compiled JS; TypeScript sources double the package |
| `**/*.map` | Sourcemaps are development aid; they add size for a package nobody debugs from the Marketplace |
| `out/test/**` | Test code has no runtime role |
| `docs/**` | The Marketplace page is derived from `README.md`, not the docs tree |
| `scripts/**` | Documentation checks are development tooling |
| `node_modules/**` | Runtime `dependencies` is empty; anything here is dev-only |
| `.vscode-test/**` | Downloaded VS Code must never ship |
| `.claude/**`, `.agents/**`, `.commandcode/**`, `AGENTS.md`, `CLAUDE.md` | Agent instructions are repository tooling |
| `SECURITY.md`, `SUPPORT.md`, `CODE_OF_CONDUCT.md` | Repository community files; the Marketplace links to the repository instead |

Do **not** ignore `README.md`, `CHANGELOG.md`, `LICENSE`, or `media/`. `vsce` reads the first three for
the listing, and `media/` contains icons the extension loads at runtime.

### 3.2 Inspect the package

```bash
npx vsce ls            # file list
npx vsce ls --tree     # layout
```

Checks:

- [ ] No `src/`, `.map`, or `node_modules/` entries.
- [ ] `media/*.svg` present (four files).
- [ ] `out/extension.js` present.
- [ ] Total size is comfortably under 1 MB. A jump of tens of KB means something leaked in.

### 3.3 Smoke-test the `.vsix`

Use a throwaway profile so Marketplace-installed extensions cannot mask a packaging error:

```bash
code --user-data-dir /tmp/pp-clean --extensions-dir /tmp/pp-clean-ext \
     --install-extension pin-point-snippets-<version>.vsix
```

- [ ] The extension appears in the Extensions view.
- [ ] Pin, note, jump, branch switch, and reload all work.
- [ ] `View → Output → PinPoint` is clean on startup.

---

## 4. Publishing

### 4.1 Prerequisites

| Requirement | Detail |
| :--- | :--- |
| Marketplace publisher ID | `ShivamParab` in `package.json` (DEC-031) |
| Extension identifier | `ShivamParab.pin-point-snippets` (ADR-0008) |
| Marketplace listing title | `Pin Point Snippets` (ADR-0009) |
| Personal Access Token | Azure DevOps PAT with **Marketplace → Manage** scope, 1-year expiry, stored in an environment variable or `vsce login`, never in the repo |
| Verified publisher | The Marketplace badge requires domain verification; optional but affects trust |
| Repository field | `repository` in `package.json` must point at the real URL, or the listing has no source link |

```bash
npx vsce login <publisher>
npx vsce publish --packagePath pin-point-snippets-<version>.vsix
```

Publishing an already-built `.vsix` is preferred over letting `vsce` rebuild: the artifact you tested is
the artifact that ships.

### 4.2 Pre-releases

For a release that needs wider testing:

```bash
npx vsce publish --pre-release
```

Pre-releases share the version series but are marked as pre-release on the Marketplace. A stable release
of the same or later version supersedes them. Do not use pre-release for a schema change that users
cannot roll back from — pin data written by a pre-release is forward-only by design
([data model §4](../architecture/data-model.md#4-migrations)).

### 4.3 What not to do

| Don't | Why |
| :--- | :--- |
| Publish from a dirty working tree | The `.vsix` will not match the tag |
| Reuse a version number | The Marketplace rejects it, and mirrors may already have cached it |
| Put the PAT in `package.json`, a script, or CI logs | It grants publish rights to the publisher |
| Publish during a VS Code release window | Marketplace and CDN instability makes failures ambiguous |

---

## 5. Post-Release Verification

Within an hour of publishing:

- [ ] The version is visible on the Marketplace page.
- [ ] `README.md` renders (badges, tables, code fences) — a malformed table is invisible until published.
- [ ] Installing from the Marketplace in a clean profile works.
- [ ] The published `.vsix` size is sane.
- [ ] The `CHANGELOG.md` section appears in the listing's changelog tab.
- [ ] A pinned line survives a window reload in the installed build.
- [ ] The `LICENSE` and repository links resolve.

Then:

- [ ] Tag the commit `v<version>` and push the tag.
- [ ] Create a GitHub release from the tag, attaching the tested `.vsix`.
- [ ] Close the milestone, if one was open.

---

## 6. When a Release Is Wrong

| Situation | Action |
| :--- | :--- |
| A defect ships | Publish a patch as soon as it is fixed. Do not wait for a batch |
| A defect corrupts pin data | Publish a patch that refuses to write the bad shape; do not ship a migration that guesses |
| The wrong file was packaged | Publish a patch; there is no edit-in-place |
| The listing is wrong (typo, broken link) | Update `README.md` and publish a patch; the listing does not update on its own |

`vsce unpublish` removes a version and is **not** a rollback: installs in the wild keep working, and a
republish of the same version is refused. Treat every publish as permanent.

If a release must be withdrawn, the fastest correct action is a patch that fails safe — for example,
refusing mutations in read-only mode — rather than removing the version users already have.

---

## 7. Release Record

Keep this in the release notes, not in a second document:

| Field | Value |
| :--- | :--- |
| Version | `x.y.z` |
| Date | `YYYY-MM-DD` |
| Schema version | The `pinpoint.version` written by this build |
| Minimum VS Code | `engines.vscode` |
| Tests | CI run link |
| Manual QA | Who ran it, which platforms |
| Known issues | Anything shipped knowingly |

The schema version row matters: it is the only record of which extension versions can read which pin
data, and it is what makes a downgrade decision possible.
