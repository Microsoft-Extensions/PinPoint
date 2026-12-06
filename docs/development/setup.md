# Development Setup

**Purpose:** Get PinPoint building, running in an Extension Development Host, and debuggable from a
clean checkout.
**Audience:** Contributor.
**Source of truth:** this document; `.vscode/launch.json` and `package.json`.
**Status:** implemented for the scaffold, core engine, visual layer, sidebar and branch layer. The
commands and scripts below match the repository; the only work left is the release phase.

---

## 1. Prerequisites

| Requirement | Version | Why |
| :--- | :--- | :--- |
| VS Code | **1.85 or newer** | `workspace.fs`, `Uri.joinPath`, `TreeItem.accessibilityInformation` |
| Node.js | **20 LTS or newer** | Build tooling only. The extension host runs VS Code's own Node, not yours. CI builds on Node 22 |
| npm | Bundled with Node | Dependency installation |
| Git | Any recent | Needed to test branch profiles; PinPoint itself never runs `git` |
| OS | Windows, macOS, or Linux | All three are supported and tested |

The Node version used for building does **not** determine the runtime: type against
`engines.vscode`, not against your installed Node. A feature available in Node 22 may not exist in the
Node shipped by the oldest supported VS Code.

---

## 2. First Run

```bash
git clone <repository-url> PinPoint
cd PinPoint
npm install
npm run compile
```

Then open the folder in VS Code and press **F5**. A second window opens — the *Extension Development
Host* — with PinPoint loaded from source. Pins created in that window are stored in that window's
workspace state, not in your normal VS Code profile.

### 2.1 Create a scratch workspace

Do not test against this repository. The repository is a documentation and source tree, and editing it
while testing confuses both Git and the extension.

```bash
mkdir ~/pinpoint-scratch && cd ~/pinpoint-scratch
git init
git checkout -b feature/scratch
printf 'alpha\nbeta\ngamma\n' > notes.txt
git add . && git commit -m "scratch"
```

Open `~/pinpoint-scratch` in the development host, then pin line 2. To test branch switching:

```bash
git checkout -b another-branch
```

The view should empty and its title should change. Switch back and the pin returns.

### 2.2 First-run checklist

- [ ] The **PinPoint** view icon appears in the activity bar.
- [ ] Pinning a line draws a gutter icon within ~75 ms.
- [ ] The CodeLens row appears above the cursor line.
- [ ] The pin survives **Developer: Reload Window**.
- [ ] `View → Output → PinPoint` shows no warnings on a clean start.

If any of these fail, see §8.

---

## 3. Scripts

| Command | Does |
| :--- | :--- |
| `npm run compile` | Type-check and emit to `out/` |
| `npm run watch` | Incremental build; keep it running while debugging |
| `npm run lint` | ESLint over `src/` |
| `npm test` | Integration tests in a downloaded VS Code |
| `npm run package` | Produce a `.vsix` with `vsce` |

`npm run watch` is the intended development loop: the Extension Development Host reloads when you
restart it (Ctrl+R in the host window), picking up the new `out/` files.

---

## 4. Debug Configuration

`.vscode/launch.json`:

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Run Extension",
      "type": "extensionHost",
      "request": "launch",
      "args": ["--extensionDevelopmentPath=${workspaceFolder}"],
      "outFiles": ["${workspaceFolder}/out/**/*.js"],
      "preLaunchTask": "${defaultBuildTask}"
    },
    {
      "name": "Run Extension (scratch workspace)",
      "type": "extensionHost",
      "request": "launch",
      "args": [
        "--extensionDevelopmentPath=${workspaceFolder}",
        "${userHome}/pinpoint-scratch"
      ],
      "outFiles": ["${workspaceFolder}/out/**/*.js"],
      "preLaunchTask": "${defaultBuildTask}"
    }
  ]
}
```

The second configuration opens the scratch folder directly, which removes the "open a folder" step
from every debug cycle. `${userHome}` resolves on all three platforms; substitute an explicit path if
your VS Code version predates it.

`.vscode/tasks.json` must define a default build task so `preLaunchTask` resolves:

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "type": "npm",
      "script": "watch",
      "problemMatcher": "$tsc-watch",
      "isBackground": true,
      "presentation": { "reveal": "never" },
      "group": { "kind": "build", "isDefault": true }
    }
  ]
}
```

`isBackground: true` with `$tsc-watch` is what lets the debugger wait for the first successful
compile instead of racing it.

---

## 5. Breakpoints and Debugging

| Break in | Works? | Notes |
| :--- | :--- | :--- |
| `src/lineTracker.ts` | Yes | Fires on every edit; use conditional breakpoints keyed on `document.uri.toString()` |
| `src/pinManager.ts` | Yes | Good for persistence and event ordering |
| `src/renderScheduler.ts` | Yes | Shows which lane a redraw was coalesced into |
| Decoration providers | Yes | Break inside `render`, not inside the `setDecorations` call |
| `deactivate()` | Only if you close the host window | Reloading does not call `deactivate` in all cases |

`debugger;` statements also work, but remove them before committing; the lint configuration rejects
them.

### 5.1 Where logs go

| Source | Location |
| :--- | :--- |
| PinPoint's own log | **View → Output → PinPoint** |
| Extension host log | **Developer: Show Logs → Extension Host** |
| JavaScript console | **Developer: Toggle Developer Tools → Console** |
| Activation failures | Extension Host log, usually the only place they appear |

PinPoint writes to its own channel for anything a user might need to report: repairs on load,
fallbacks, refused mutations, and performance summaries. Anything else is a bug in the logging
discipline ([contributing](contributing.md)).

---

## 6. Testing Against Real Workspace Shapes

Branch behavior is the part most likely to differ from the assumptions. Verify each of these at least
once before touching `gitBranchResolver.ts`:

| Shape | How to create | What should happen |
| :--- | :--- | :--- |
| Normal repository | `git init` in a folder | Branch name in the view description |
| Non-Git folder | A folder with no `.git` | `default` profile, pins work |
| Detached HEAD | `git checkout <sha>` | `detached` profile |
| Worktree | `git worktree add ../wt -b wt-branch` | The worktree's own branch |
| Submodule | `git submodule add <repo> sub` | Usually `detached` |
| Multi-root | Add both a Git and a non-Git folder to one window | Both folders listed, separate branches |
| Remote | **Remote-SSH** or a Dev Container | Extension runs remotely; branch resolves there |

The repository must not contain committed `.git` directories for these tests. Fixtures are generated
at runtime; see [testing §4](testing.md#4-fixtures).

---

## 7. Dependency Rules in Practice

```bash
npm ls --omit=dev        # must print nothing but the package itself
```

If you find yourself wanting a package, the answer is almost always a pure function in `src/`:

| Want | Do instead |
| :--- | :--- |
| `simple-git` | Read `.git/HEAD` ([branch isolation](../architecture/branch-isolation.md)) |
| `parse-git-config` | Parse one `gitdir:` line |
| A glob library | Only fixed relative paths are needed |
| A date library | `Intl.DateTimeFormat` for display; store epoch numbers |
| A UUID package | `crypto.randomUUID()` |
| A debounce package | 20 lines in `RenderScheduler` |

Dev-only packages are unrestricted; see [ADR-0001](../decisions/0001-zero-external-dependencies.md).

---

## 8. Common Setup Problems

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| F5 opens the host but PinPoint is absent | `out/` missing or stale | `npm run compile`; check the Extension Host log |
| `Cannot find module 'vscode'` | Running `node out/extension.js` directly | Run through the Extension Development Host |
| Type errors only after a VS Code update | `@types/vscode` newer than `engines.vscode` | Pin both to the same minor |
| Tests time out downloading VS Code | No network on first run | Allow network, or pre-seed `.vscode-test/` |
| `npm test` fails on Linux CI | No display server | Wrap in `xvfb-run -a` |
| Breakpoints never hit | `sourceMap` off or `outFiles` wrong | Ensure `"sourceMap": true` in `tsconfig.json` |
| Pins do not persist between runs | Testing in an untitled file, or different folders | Use a saved file inside a workspace folder |
| `deactivate` never runs | Window closed, not reloaded, on some platforms | Test teardown by closing the host window |
| Branch always `default` in a remote window | Extension forced to `ui` kind | Remove any `remote.extensionKind` override |

---

## 9. Clean Rebuild

When the build acts haunted, in this order:

```bash
rm -rf out node_modules .vscode-test
npm install
npm run compile
```

Do not commit `out/`, `.vscode-test/`, or `node_modules/`. The `.vscodeignore` rules that keep them out
of the package are in [release](release.md#3-packaging).
