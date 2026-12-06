# ADR 0001: Zero External Runtime Dependencies

**Purpose:** Records why the runtime dependency list stays empty and what that costs.
**Status:** Accepted — 2026-11-28
**Audience:** Contributor.
**Source of truth:** this ADR for the policy; [`docs/development/setup.md`](../development/setup.md#7-dependency-rules-in-practice)
for the practical workaround table.

---

## Context

PinPoint needs four capabilities that normally arrive as packages:

| Need | The usual package |
| :--- | :--- |
| Find the current Git branch | `simple-git`, `parse-git-config`, or the built-in Git extension's API |
| Match file paths | `minimatch` |
| Format dates in the tree tooltip | `dayjs`, `date-fns` |
| Debounce redraws | `lodash.debounce` |

Every one of them is a supply-chain surface, an activation cost, and a licence to track. For a small
utility extension, those costs are paid by every user on every window load, in exchange for code that
saves the author a few hours.

The extension's actual requirements are narrow: read one line of one file, compare strings, format a
timestamp, and set a timer.

## Decision

1. **`dependencies` in `package.json` is permanently empty.** The extension runs on the VS Code API and
   Node's standard library only.
2. **`devDependencies` are unrestricted** — TypeScript, ESLint, the test harness, and `vsce` are build
   tools, not shipped runtime.
3. **Documentation tooling is dev-only and exempt** (DEC-006). `markdownlint` and link checking do not
   ship in the `.vsix`.
4. **A runtime dependency requires an ADR that supersedes this one.** It is not a review comment.

### Enforcement

| Gate | Check |
| :--- | :--- |
| CI | `npm ls --omit=dev` must print only the package itself |
| Package inspection | `.vscodeignore` excludes `node_modules/**`; `vsce ls` must show none |
| Review | A new entry under `dependencies` fails the PR checklist |

## Consequences

**Gained**

- **No supply chain.** Nothing third-party executes in the extension host.
- **Instant activation.** No module graph to resolve beyond PinPoint's own compiled files.
- **Package size** stays far below the Marketplace norm; the `.vsix` is dominated by four SVGs and the
  compiled JS.
- **No licence obligations** beyond MIT, because there is nothing to redistribute.
- **Predictable audits.** A security reviewer reads `src/`, not a transitive tree.

**Cost**

- **Hand-written Git resolution.** Worktrees, submodules, detached HEAD, `gitdir:` normalization, and
  remote file systems are now PinPoint's problem, with their own tests
  ([branch isolation](../architecture/branch-isolation.md)).
- **Hand-written tree view.** Grouping, sorting, badges, and menus are extension code.
- **No upstream fixes.** A bug in our `HEAD` parser is ours to find; a bug in `simple-git` would
  eventually be fixed by someone else.
- **Reinventing small utilities.** A debounce, a path normalizer, and a timestamp formatter each had to
  be written and tested.

The cost is bounded and enumerable; the avoided cost is unbounded and invisible.

## Alternatives rejected

| Alternative | Why rejected |
| :--- | :--- |
| **Allow a curated dependency list** | Every dependency is a permanent decision with a security and size cost. "Curated" becomes "whatever the current maintainer accepts", which is how the rule dies |
| **Use `vscode.git`'s API** | Not a dependency in `package.json`, but the same coupling: activation order, an unstable internal API, and no branch at all when the Git extension is disabled ([ADR-0003](0003-standalone-git-over-git-extension-api.md)) |
| **Bundle dependencies with esbuild** | Bundling keeps the shipped `dependencies` empty while adding build complexity, and it does not remove the upstream code or its licence. Compatible with this ADR, but unnecessary now that there are no dependencies |
| **Vendor specific functions** | Copying `lodash.debounce` into `src/` is a dependency with the licence header filed off. Write the 20 lines instead |

## Notes

Bundling with `esbuild` remains available if the compiled output ever becomes a startup problem. It
would be a build-only change and would not supersede this ADR.

Revisit this decision if a requirement appears that genuinely cannot be met in a few dozen lines —
for example, parsing packfiles, which PinPoint deliberately does not do.
