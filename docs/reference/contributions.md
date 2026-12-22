# Extension Contributions

**Purpose:** The `package.json` surface: identity, activation, commands, menus, views, and
capabilities, as contributed.
**Audience:** Contributor.
**Source of truth:** this document for the manifest shape; [settings](settings.md#6-manifest-block) for
the `contributes.configuration` object, which is deliberately **not duplicated here**.
**Status:** implemented — the manifest, all seven commands, the `togglePin` keybinding, the
`pinpointExplorer` view with its activity-bar container and three welcome states, and the tree menus
exist. The first release is prepared as version `1.0.0`; Marketplace identifier is
`ShivamParab.pin-point-snippets` (DEC-032), with the Marketplace title `Pin Point Snippets` (DEC-033).

Why this document exists separately from the code: the manifest is the extension's public contract.
Marketplace visibility, activation cost, and menu behavior are all decided here, and a wrong `when`
clause silently hides a command with no error anywhere.

---

## 1. Identity and Top-Level Fields

| Field | Value | Notes |
| :--- | :--- | :--- |
| `name` | `pin-point-snippets` | Marketplace identifier suffix; unique in the Marketplace, independent of the repository and command IDs |
| `displayName` | `Pin Point Snippets` | Marketplace title; product branding remains PinPoint (DEC-033) |
| `description` | `Branch-aware line pins that follow your edits.` | One sentence; shown in search |
| `version` | `1.0.0` (first release candidate) | Semver per [release](../development/release.md) |
| `publisher` | `ShivamParab` | Marketplace publisher ID (DEC-031) |
| `license` | `MIT` | Matches [`LICENSE`](../../LICENSE) |
| `engines.vscode` | `^1.85.0` | Floor for `workspace.fs`, `Uri.joinPath`, and `TreeItem.accessibilityInformation` |
| `categories` | `["Other"]` | Not `"Linters"` or `"Programming Languages"` |
| `keywords` | `pins`, `bookmarks`, `line`, `todo`, `git`, `branch` | Search terms; no keyword stuffing |
| `main` | `./out/extension.js` | Compiled output, not `src/` |
| `extensionKind` | `["workspace"]` | Robustness requirement: branch resolution reads `.git` through `workspace.fs` |
| `activationEvents` | `["onStartupFinished"]` | Decorations must be restored without a visible delay |
| `dependencies` | `{}` | The zero-dependency rule ([ADR-0001](../decisions/0001-zero-external-dependencies.md)) |

**No `browser` entry.** Omitting it is what makes the extension not load on `vscode.dev`, which is the
intended outcome: the extension needs file system access to `.git`, and silently running with no branch
support would be worse than not running ([known limitations](../guides/known-limitations.md)).

`extensionKind: ["workspace"]` is not cosmetic. In a Remote-SSH or Dev Container window, a
`ui`-kind extension runs on the local machine and cannot read the remote folder's `.git`; branch
detection would always be `default`. Declaring `workspace` pins the extension to the side where the
files are.

---

## 2. Manifest Skeleton

`contributes.configuration` is abbreviated here on purpose; its canonical JSON lives in
[settings §6](settings.md#6-manifest-block).

```json
{
  "name": "pin-point-snippets",
  "displayName": "Pin Point Snippets",
  "description": "Branch-aware line pins that follow your edits.",
  "version": "1.0.0",
  "publisher": "ShivamParab",
  "license": "MIT",
  "engines": { "vscode": "^1.85.0" },
  "categories": ["Other"],
  "keywords": ["pins", "bookmarks", "line", "todo", "git", "branch"],
  "extensionKind": ["workspace"],
  "main": "./out/extension.js",
  "activationEvents": ["onStartupFinished"],

  "capabilities": {
    "untrustedWorkspaces": {
      "supported": true,
      "description": "PinPoint reads .git/HEAD and workspace files to track pins. It never executes workspace code."
    },
    "virtualWorkspaces": {
      "supported": true,
      "description": "Works in virtual workspaces. Branch detection falls back to the default profile when .git is unavailable."
    }
  },

  "contributes": {
    "commands": [ /* §3 */ ],
    "menus": { /* §4 */ },
    "keybindings": [ /* §5 */ ],
    "viewsContainers": { /* §6 */ },
    "views": { /* §6 */ },
    "viewsWelcome": [ /* §6 */ ],
    "configuration": { /* settings.md §6 */ }
  },

  "scripts": { /* §8 */ },
  "dependencies": {},
  "devDependencies": { /* §8 */ }
}
```

---

## 3. Commands

Every command must have a `title` and `category`; the palette shows `PinPoint: <title>`.

| ID | `title` | `icon` | Purpose |
| :--- | :--- | :--- | :--- |
| `pinpoint.togglePin` | Toggle Pin | `$(pin)` | Pin or unpin the cursor line, or an explicit URI and line |
| `pinpoint.jumpTo` | Jump to Pin | — | Reveal a pin, or pick one when invoked from the palette |
| `pinpoint.setNote` | Set Note | `$(edit)` | Add, edit, or clear a note; targets the cursor line when invoked without an argument |
| `pinpoint.setTags` | Set Tags | `$(tag)` | Add, edit, or clear a pin's tags; targets the cursor line when invoked without an argument |
| `pinpoint.removePin` | Remove Pin | `$(trash)` | Remove a pin by id, including from a closed file |
| `pinpoint.revealFile` | Reveal File | — | Open a pin's file without jumping |
| `pinpoint.refresh` | Refresh Pins | `$(refresh)` | Re-resolve branches and rebuild the view |

```json
"commands": [
  { "command": "pinpoint.togglePin", "title": "Toggle Pin", "category": "PinPoint", "icon": "$(pin)" },
  { "command": "pinpoint.jumpTo", "title": "Jump to Pin", "category": "PinPoint" },
  { "command": "pinpoint.setNote", "title": "Set Note", "category": "PinPoint", "icon": "$(edit)" },
  { "command": "pinpoint.setTags", "title": "Set Tags", "category": "PinPoint", "icon": "$(tag)" },
  { "command": "pinpoint.removePin", "title": "Remove Pin", "category": "PinPoint", "icon": "$(trash)" },
  { "command": "pinpoint.revealFile", "title": "Reveal File", "category": "PinPoint" },
  { "command": "pinpoint.refresh", "title": "Refresh Pins", "category": "PinPoint", "icon": "$(refresh)" }
]
```

The `icon` values are codicon references, not asset paths. They are used by inline menu actions in the
tree, where a text label would be too wide.

---

## 4. Menus

Two contributions, plus the palette suppression that keeps argument-only commands out of the list.

```json
"menus": {
  "view/title": [
    {
      "command": "pinpoint.refresh",
      "when": "view == pinpointExplorer",
      "group": "navigation"
    }
  ],
  "view/item/context": [
    {
      "command": "pinpoint.removePin",
      "when": "view == pinpointExplorer && viewItem =~ /^pinpoint\\.pin\\./",
      "group": "inline"
    },
    {
      "command": "pinpoint.setNote",
      "when": "view == pinpointExplorer && viewItem =~ /^pinpoint\\.pin\\./",
      "group": "inline"
    },
    {
      "command": "pinpoint.setTags",
      "when": "view == pinpointExplorer && viewItem =~ /^pinpoint\\.pin\\./",
      "group": "inline"
    },
    {
      "command": "pinpoint.revealFile",
      "when": "view == pinpointExplorer && viewItem =~ /^pinpoint\\.file/",
      "group": "navigation"
    }
  ],
  "commandPalette": [
    { "command": "pinpoint.removePin", "when": "false" },
    { "command": "pinpoint.revealFile", "when": "false" }
  ]
}
```

| Clause | Why it is exactly this |
| :--- | :--- |
| `view == pinpointExplorer` | View IDs are global; without it the button appears on every tree view in the window |
| `viewItem =~ /^pinpoint\.pin\./` | Matches all three pin statuses without enumerating them; a new status does not need a menu change |
| `inline` group on `removePin`, `setNote` and `setTags` | Hover actions on the row; the context menu also shows them |
| `when: "false"` in `commandPalette` | Removes an entry that cannot work without an argument. The commands remain callable by their IDs |

`when: "false"` is a string, not a boolean. Writing `false` unquoted is a manifest error that VS Code
reports only in the developer log.

---

## 5. Keybindings

```json
"keybindings": [
  {
    "command": "pinpoint.togglePin",
    "key": "ctrl+alt+p",
    "mac": "cmd+alt+p",
    "when": "editorTextFocus"
  }
]
```

| Decision | Reason |
| :--- | :--- |
| One binding only | Every additional default binding competes with another extension's chord for a feature used a few times a day |
| `editorTextFocus` | Without it, the binding fires while focus is in the terminal, the search box, or the tree, and the command silently does nothing useful |
| `jumpTo` unbound | It is a navigation action; `Ctrl+Alt+P` is taken and a second chord would be memorable only to the author |

The README documents the same binding. If it changes here, it changes there.

---

## 6. Views

```json
"viewsContainers": {
  "activitybar": [
    { "id": "pinpoint", "title": "PinPoint", "icon": "media/activity-pin.svg" }
  ]
},
"views": {
  "pinpoint": [
    { "id": "pinpointExplorer", "name": "Pins" }
  ]
},
"viewsWelcome": [
  {
    "view": "pinpointExplorer",
    "when": "!pinpoint.readOnly && !pinpoint.hasPins && workspaceFolderCount != 0",
    "contents": "No pins in this branch yet.\nPut the cursor on a line and run **PinPoint: Toggle Pin**.\n[Pin the current line](command:pinpoint.togglePin)"
  }
]
```

The manifest contributes three welcome states, all on `pinpointExplorer`:

| `when` | Contents |
| :--- | :--- |
| `workspaceFolderCount == 0` | Explains that a folder must be open, because pins are stored per workspace folder |
| `pinpoint.readOnly` | Explains the newer-schema read-only state and that existing pins are still listed |
| `!pinpoint.readOnly && !pinpoint.hasPins && workspaceFolderCount != 0` | The empty-profile state with the command link |

| Rule | Reason |
| :--- | :--- |
| Container ID `pinpoint`, view ID `pinpointExplorer` | Referenced by menus, `createTreeView`, and `viewsWelcome`; all three must agree |
| Icon is an SVG file path, not a codicon | Activity-bar contribution icons are paths |
| `viewsWelcome` has a command link | An empty tree with no action is the most common "is this broken?" report |
| No `contextualTitle` or `icon` on the view | The container already names it; a second icon adds noise |

---

## 7. Capabilities

| Capability | Value | Justification |
| :--- | :--- | :--- |
| `untrustedWorkspaces.supported` | `true` | The extension never executes workspace code; it reads `.git/HEAD` and line text. A malicious `HEAD` can only choose a storage key ([branch isolation §9](../architecture/branch-isolation.md#9-security-scope)) |
| `virtualWorkspaces.supported` | `true` | All file access goes through `workspace.fs`, which works on virtual file systems. Branch detection degrades to `default` |
| `browser` entry | absent | Web is unsupported by design |

Declaring `untrustedWorkspaces.supported: false` would disable PinPoint in Restricted Mode for no
security benefit. Declaring `virtualWorkspaces.supported: false` would refuse to load in a workspace
where the feature works with one documented degradation.

---

## 8. Scripts and Dev Dependencies

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `vscode:prepublish` | `npm run compile` | `vsce` runs this before packaging |
| `compile` | `tsc -p ./` | Type-check and emit to `out/` |
| `watch` | `tsc -watch -p ./` | Development loop |
| `lint` | `eslint src` | Lint (`eslint.config.mjs`) |
| `test` | `node ./out/test/runTest.js` | `@vscode/test-electron` harness |
| `package` | `vsce package` | Produce a `.vsix` |

Dev dependencies, all pinned by major and none shipped at runtime:

| Package | Why |
| :--- | :--- |
| `typescript` | Compilation; `strict` is required |
| `@types/vscode` | Must match `engines.vscode`; a mismatch is the most common build break |
| `@types/node` | Node APIs used by the extension host |
| `eslint`, `@eslint/js`, `typescript-eslint` | Lint (`eslint.config.mjs` flat config) |
| `@vscode/test-electron` | Integration test harness |
| `@vscode/vsce` | Packaging |
| `mocha`, `@types/mocha` | Test runner inside the harness |

The zero-dependency rule constrains `dependencies`, not `devDependencies`
([ADR-0001](../decisions/0001-zero-external-dependencies.md)). These packages are not installed for
users and are not part of the extension host's module graph.

---

## 9. Source Layout

| Path | Contents |
| :--- | :--- |
| `src/extension.ts` | `activate`, `deactivate`, wiring only |
| `src/pinManager.ts` | Registry, persistence, events |
| `src/lineTracker.ts` | Change handling, mapping, reconciliation, `reconcileDocument` |
| `src/uriUtils.ts` | URI containment and rename remapping |
| `src/fileSystemWatch.ts` | Rename/delete/restore handling |
| `src/decorationController.ts` | Decoration types and rendering |
| `src/renderScheduler.ts` | Decoration, tree and CodeLens lanes |
| `src/renderMetrics.ts` | Render sampling and p95 logging |
| `src/pinCodeLensProvider.ts` | CodeLens provider |
| `src/pinTreeDataProvider.ts` | Tree provider |
| `src/gitBranchResolver.ts` | Branch resolution and watching |
| `src/commands/index.ts` | Command registration |
| `src/config.ts` | Typed settings reader and clamping |
| `src/log.ts` | Output channel and `guard()` |
| `src/test/unit/` | Pure tests with no host dependency |
| `src/test/suite/` | Integration tests |
| `media/` | SVGs; see [visual layer §3](../architecture/visual-layer.md#3-gutter-assets) |
| `out/` | Compiled output; never edited, never committed |

`.vscodeignore` must exclude `src/`, `out/test/`, `docs/`, `scripts/`, `.github/`, `tsconfig.json`, and
the lockfile's dev-only content. Packaging details belong to [release](../development/release.md).

---

## 10. Manifest Checklist

- [ ] `dependencies` is `{}` and `npm ls --omit=dev` prints nothing.
- [ ] `engines.vscode` matches `@types/vscode`.
- [ ] Every command ID in §3 is registered in `src/commands/`.
- [ ] Every `when` clause references an ID that exists in this file.
- [ ] `contributes.configuration` matches [settings §6](settings.md#6-manifest-block) exactly.
- [ ] `publisher` matches the Marketplace publisher ID `ShivamParab`.
- [ ] No `browser` entry.
- [ ] `activationEvents` contains exactly `onStartupFinished`.
