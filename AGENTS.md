# AGENTS.md

Instructions for AI coding agents (Claude Code, Codex, Copilot, Cursor, Gemini, OpenCode and others)
working in this repository. Humans: the same rules live in
[`docs/development/contributing.md`](docs/development/contributing.md); this file points at them.

## What this is

PinPoint is a VS Code extension: branch-aware line pins that follow edits. TypeScript, `strict`, **zero
runtime dependencies**, built to `out/` with `tsc`. Published to the Visual Studio Marketplace with
`vsce`.

## Branches — read before you commit

| Branch | Purpose | Who writes to it |
| :--- | :--- | :--- |
| `main` | Released code only. Every merge publishes to the Marketplace | PR from `development` (or `hotfix/*`) only |
| `development` | Integration branch; always green | PRs from feature branches |
| `feat/…`, `fix/…`, `docs/…`, `chore/…`, `p<N>-<NN>-…` | One concern each | You |

- Branch from `development`, open the PR against `development`.
- **Never commit or push directly to `main` or `development`.** Never open a PR from a feature branch
  into `main`; CI rejects it.
- A release is a PR `development → main` with a version bump; see the `pinpoint-release` skill.

## Commands

```bash
npm ci                         # install (dev tooling only)
npm run compile                # tsc → out/
npm run lint                   # eslint src
npm test                       # unit + integration in a real VS Code (Linux: xvfb-run -a npm test)
npm test -- --grep LT-         # one test group
node scripts/check-docs.mjs    # docs links, anchors, index, headers, terminology
npx --yes markdownlint-cli2@0.13.0
npx vsce package               # build the .vsix
```

## Rules that get a change rejected

1. **`PinManager` is the only writer of pin state.** Nothing else mutates a `Pin`
   ([internal API §1](docs/reference/internal-api.md#1-ownership-rules)).
2. **No runtime dependency.** `dependencies` in `package.json` stays empty
   ([ADR-0001](docs/decisions/0001-zero-external-dependencies.md)).
3. **No `any` in exported signatures, no `@ts-ignore`, no non-null assertions on API results, no
   `console.log`** (use the `Logger`).
4. **Pure logic imports no `vscode` value** and is unit-tested in `src/test/unit/`.
5. **Docs change in the same PR as behavior.** Command IDs and setting keys in prose are copy-exact.
6. **Terminology** follows [`docs/glossary.md`](docs/glossary.md): `orphaned` (line lost) and
   `missing-file` (file gone) are different states.
7. **An ADR comes first** when a change alters an ownership rule, the persisted schema, a command or
   setting ID, the dependency policy, a visible default, or a supported platform
   ([contributing §9](docs/development/contributing.md#9-when-a-decision-record-is-required)).

Full conventions: [contributing](docs/development/contributing.md). Architecture:
[overview](docs/architecture/overview.md). Tests: [testing](docs/development/testing.md).

## Feature workflow

1. Read the spec for the area you touch (`docs/architecture/*`, `docs/reference/*`) and the
   [decision log](docs/decisions/README.md). Do not re-open a settled decision silently.
2. Branch from `development`.
3. Write or extend a test with a stable ID (`LT-`, `FS-`, `BR-`, `UI-`, `TV-`, …) — failing first for a
   bug.
4. Make the smallest change that passes. One logical change per commit:
   `<type>(<scope>): <imperative summary>` (types and scopes in
   [contributing §6](docs/development/contributing.md#6-commits)).
5. Update the doc that describes the behavior and add a `CHANGELOG.md` `Unreleased` entry if users see it.
6. Before opening the PR, run compile, lint, test, and both docs checks. Under ~400 changed lines.

## Project skills

Task playbooks live in [`.claude/skills/`](.claude/skills/), in the open `SKILL.md` format (YAML
front-matter `name` + `description`, Markdown body). Harnesses that load skills discover them there; any
other agent should open the matching file when the task fits.

| Skill | Use when |
| :--- | :--- |
| [`pinpoint-feature`](.claude/skills/pinpoint-feature/SKILL.md) | Starting any feature or fix: branch, spec, test, docs, PR to `development` |
| [`pinpoint-command-or-setting`](.claude/skills/pinpoint-command-or-setting/SKILL.md) | Adding or changing a command, menu, keybinding, or `pinpoint.*` setting |
| [`pinpoint-testing`](.claude/skills/pinpoint-testing/SKILL.md) | Writing, running, or debugging unit and integration tests |
| [`pinpoint-docs`](.claude/skills/pinpoint-docs/SKILL.md) | Editing anything under `docs/`, root Markdown, or writing an ADR |
| [`pinpoint-release`](.claude/skills/pinpoint-release/SKILL.md) | Cutting a release: `development → main`, version bump, Marketplace publish |
