# PinPoint

**Pin lines that stay put.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/Microsoft-Extensions/PinPoint/actions/workflows/ci-implementation.yaml/badge.svg?branch=main)](https://github.com/Microsoft-Extensions/PinPoint/actions/workflows/ci-implementation.yaml)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=ShivamDParab_PinPoint&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=ShivamDParab_PinPoint)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=ShivamDParab_PinPoint&metric=coverage)](https://sonarcloud.io/summary/new_code?id=ShivamDParab_PinPoint)
[![Semgrep](https://img.shields.io/badge/Semgrep-code%20scanning-1B8A5A?logo=semgrep)](https://github.com/Microsoft-Extensions/PinPoint/security/code-scanning)

> **Status: pre-release.** PinPoint is not published to the Marketplace yet. The core engine, visual
> layer, sidebar, branch isolation and filesystem resilience are implemented and tested; packaging and
> release remain. See the [implementation roadmap](docs/roadmap/implementation-plan.md).

PinPoint is a zero-dependency VS Code extension for marking lines you need to come back to —
a TODO you are not done with, a function you are reviewing, a config value you keep re-finding.
Unlike a plain bookmark, a PinPoint pin **follows its line** as code moves, and pins are kept in
**separate profiles per Git branch** so a feature branch never inherits another branch's notes.

## Why PinPoint

- **Pins survive editing.** Insert a hundred lines above a pin, run a formatter, cut and paste a
  block — the pin lands back on the right code.
- **Branch-aware by default.** Switching branches switches pin profiles automatically, with no Git
  extension installed.
- **No dependencies.** The extension ships with an empty runtime `dependencies` block; branch
  detection reads `.git/HEAD` directly.
- **Everything stays local.** Pins are stored in the workspace's own state. No account, no network,
  no telemetry.

## Features

| Feature | Status |
| :--- | :--- |
| Pin / unpin any line, from the keyboard, command palette, CodeLens, or the gutter hover hint | implemented |
| Pins follow insertions, deletions, formatting, and cut/paste | implemented |
| Per-Git-branch pin profiles, with a `default` profile for non-Git folders | implemented |
| Rename/delete resilience: pins follow moved files and mark missing ones | implemented |
| Gutter pin icons, subtle line highlight, end-of-line note decoration | implemented |
| Clickable “Pin line” CodeLens on the active line | implemented |
| Sidebar explorer grouped by file, with `active` / `orphaned` / `missing-file` status | implemented |
| Jump to a pin, revealing it centered in the editor | implemented |
| Notes and tags on pins | implemented |

## Install

PinPoint is not on the Marketplace yet.

From source:

```bash
npm install
npm run compile
npm run package                       # produces pin-point-snippets-<version>.vsix
code --install-extension pin-point-snippets-<version>.vsix
```

## Quick start

1. Put the cursor on a line and either click **Pin line** above it or run
   **PinPoint: Toggle Pin** from the command palette (`Ctrl+Alt+P` / `Cmd+Alt+P`).
2. Open the **PinPoint** view in the activity bar — pins are grouped by file.
3. Click a pin to jump back to it, or toggle the line again to unpin it. Gutter icons are
   decorations and cannot be clicked; the hover hint on an unpinned cursor line offers **Pin this
   line**.

## Commands

| Command | ID | Default keybinding | Description |
| :--- | :--- | :--- | :--- |
| PinPoint: Toggle Pin | `pinpoint.togglePin` | `Ctrl+Alt+P` / `Cmd+Alt+P` | Pins the line under the cursor, or removes the pin already on it |
| PinPoint: Jump to Pin | `pinpoint.jumpTo` | — | Opens the file and scrolls the selected pin to the center of the editor |
| PinPoint: Set Note | `pinpoint.setNote` | — | Adds, edits, or clears a note; targets the cursor line when invoked without an argument |
| PinPoint: Remove Pin | `pinpoint.removePin` | — | Removes a pin by id, including from a closed file (tree menu only) |
| PinPoint: Reveal File | `pinpoint.revealFile` | — | Opens a pin's file without jumping (tree menu only) |
| PinPoint: Refresh Pins | `pinpoint.refresh` | — | Rebuilds the view and decorations |

Full reference: [`docs/reference/commands.md`](docs/reference/commands.md).

## Settings

| Setting | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `pinpoint.showCodeLens` | `boolean` | `true` | Show the “Pin line” CodeLens above the active line |
| `pinpoint.decorationStyle` | `"full"` \| `"gutter"` \| `"none"` | `"full"` | How much visual decoration to draw for pins |
| `pinpoint.debounceMs` | `number` | `75` | Delay before redrawing decorations after edits |
| `pinpoint.searchRadiusLines` | `integer` | `25` | Lines above and below a pin searched when re-anchoring its text |

Full reference: [`docs/reference/settings.md`](docs/reference/settings.md).

## How it works

- **`PinManager`** owns the pin registry and persists it to `workspaceState`, bucketed by branch.
- **`LineTracker`** listens for document changes, shifts pin lines by the edit's line delta, then
  re-anchors a displaced pin by searching nearby lines for its stored text. A pin whose text cannot
  be found becomes `orphaned` instead of silently landing on unrelated code.
- **`DecorationController`** draws gutter icons and highlights, batched behind a short debounce.
- **`PinTreeDataProvider`** feeds the sidebar; **`PinCodeLensProvider`** offers click-to-pin.
- **Branch resolution** reads `.git/HEAD` directly via the workspace file system API, falling back
  to a `default` profile for non-Git folders, worktrees, and unreadable repositories.

Details: [`docs/architecture/overview.md`](docs/architecture/overview.md).

## Compatibility

| Environment | Support |
| :--- | :--- |
| VS Code Desktop, local folder | supported — primary target |
| Remote-SSH / Dev Containers / WSL | designed for, not yet verified — branch resolution uses the workspace FS API |
| VS Code for the Web (`vscode.dev`) | **not supported**; the extension needs filesystem access |
| Non-Git folder | supported — pins stored under the `default` profile |
| Multi-root workspace | supported — see [`docs/guides/known-limitations.md`](docs/guides/known-limitations.md) |

Minimum VS Code version: **1.85** (recorded in `package.json` as `engines.vscode`).

## Documentation

> Some linked documents are still being written; the [documentation index](docs/README.md) shows the
> current state of every file.

| Start with | For |
| :--- | :--- |
| [Documentation index](docs/README.md) | Every document, by audience |
| [User guide](docs/guides/user-guide.md) | Day-to-day use |
| [Troubleshooting](docs/guides/troubleshooting.md) | When a pin looks wrong |
| [Glossary](docs/glossary.md) | Terminology, including `orphaned` vs `missing-file` |
| [Architecture overview](docs/architecture/overview.md) | How the pieces fit |

## Roadmap

| Phase | Scope | Status |
| :--- | :--- | :--- |
| 1 | Core engine, line tracking, persistence | Done |
| 2 | Visual layer, gutter hints, CodeLens | Code-complete (gate open) |
| 3 | Sidebar tree view, hover previews, notes | Code-complete (gate open) |
| 4 | Branch isolation and filesystem resilience | Code-complete (gate open) |

Full detail: [`docs/roadmap/implementation-plan.md`](docs/roadmap/implementation-plan.md).

## Code quality

The badges are live, not snapshots: they read the latest run of
[`ci-implementation.yaml`](.github/workflows/ci-implementation.yaml) and the SonarQube Cloud project,
so nothing in this file needs updating after a scan.

| Check | Results |
| :--- | :--- |
| ESLint, compile, and tests on Linux, Windows, and macOS | [Actions runs](https://github.com/Microsoft-Extensions/PinPoint/actions/workflows/ci-implementation.yaml) |
| Documentation structure and Markdown style | same workflow, `Docs` job |
| SonarQube Cloud quality gate, coverage, bugs, and code smells | [SonarQube Cloud dashboard](https://sonarcloud.io/summary/new_code?id=ShivamDParab_PinPoint) |
| Semgrep findings | [Code scanning alerts](https://github.com/Microsoft-Extensions/PinPoint/security/code-scanning) (SARIF from the `Semgrep` job) |

Static result counts are deliberately not copied here because they would go stale between scans.

## Contributing

See [`docs/development/contributing.md`](docs/development/contributing.md) and the
[code of conduct](CODE_OF_CONDUCT.md). Security issues: [SECURITY.md](SECURITY.md). Support:
[SUPPORT.md](SUPPORT.md).

## License

[MIT](LICENSE) © PinPoint contributors.
