# Contributing to PinPoint

**Purpose:** The rules every change must follow, from code shape to commit message to when a decision
record is required.
**Audience:** Contributor.
**Source of truth:** this file.

PinPoint is deliberately small: a zero-dependency extension that tracks lines and remembers them per
branch. Most contributions should be smaller than they first appear. If a change makes the extension
harder to reason about, it is probably the wrong change.

---

## 1. Before You Start

| Read | Why |
| :--- | :--- |
| [Setup](setup.md) | Get the host running and a scratch workspace created |
| [Testing](testing.md) | Know which layer your change is tested at |
| [Architecture overview](../architecture/overview.md) | Ownership rules; they are not negotiable |
| [Decision log](../decisions/README.md) | A settled question should not be re-opened by accident |

For anything larger than a bug fix, open an issue first. A design that conflicts with an existing ADR is
cheaper to redirect before it is written.

---

## 2. Repository Map

| Path | What lives there |
| :--- | :--- |
| `src/` | Extension source; one module per responsibility ([layout](../reference/contributions.md#9-source-layout)) |
| `media/` | SVGs used at runtime |
| `src/test/` | Unit and integration tests |
| `docs/` | The documentation set; start at [`docs/README.md`](../README.md) |
| `docs/decisions/` | ADRs and the decision log |
| `docs/archive/` | Historical material; never edit |

Code is built to `out/`, which is generated and never committed.

---

## 3. Documentation Conventions

These apply to every file under `docs/` and to the root documents.

1. **One concept per file.** Target 150–400 lines. Plain GitHub-flavored Markdown, no front-matter.
2. **Header block.** Every document opens with:

   ```markdown
   **Purpose:** …
   **Audience:** …
   **Source of truth:** planned | src/…
   ```

3. **Status banner.** Behavior that is specified but not implemented carries:

   > Status: planned — specifies behavior not yet implemented.

   Once the code exists, replace the banner with the concrete source path.
4. **Terminology is normative.** All terms defer to [`docs/glossary.md`](../glossary.md).
   `orphaned` and `missing-file` are never used interchangeably.
5. **Diagrams are Mermaid.** Inline in the document that explains them; not duplicated into
   `docs/assets/` ([policy](../assets/diagrams/README.md)).
6. **Relative links only.** No absolute local paths.
7. **Indexed or it does not exist.** Every `docs/` file must be listed in
   [`docs/README.md`](../README.md).
8. **Code references are copy-exact.** Command IDs, setting keys, and class names in prose must match
   the source; a typo here becomes a support ticket.

---

## 4. Code Conventions

| Rule | Detail |
| :--- | :--- |
| TypeScript `strict` | Required. Do not add `// @ts-ignore` to silence a real error |
| No `any` in exported signatures | Use `unknown` and narrow, or define a type |
| Pure functions first | If logic needs no editor, it must not import a `vscode` value |
| One module, one responsibility | `lineTracker.ts` maps changes; it does not render |
| No stateless classes | A class with no fields should be a function |
| `async` only where required | Event handlers stay synchronous; queue asynchronous work |
| No `console.log` | Use the `Logger`. Anything a user might report goes to the output channel |
| No non-null assertions on API results | `editor!` becomes a crash when the editor closes mid-operation |
| Comments explain **why** | A rule that is not obvious should link the document section that explains it |

### 4.1 Ownership rules are architectural

`PinManager` is the only writer of pin state. A module that mutates a `Pin` directly is rejected even
if its tests pass, because the failure mode is a drifting gutter that no test sees. See
[internal API §1](../reference/internal-api.md#1-ownership-rules).

### 4.2 Naming

| Pattern | Use |
| :--- | :--- |
| `onDid<Thing>` | An event property on a class, matching VS Code's convention |
| `handle<Event>` | An adapter that converts a VS Code event into internal work |
| `resolve<Thing>` | An async lookup that may fail (`resolveBranch`) |
| `apply<Thing>` | A synchronous mutation (`applyUpdates`) |
| `compute<Thing>` | A pure calculation (`computeUpdates`) |
| `is<Condition>` | A boolean predicate (`isCovered`) |

A name that implies the wrong synchronicity is a bug: `getCurrentBranch` was renamed to `resolveBranch`
for exactly this reason (DEC-024).

### 4.3 Errors

| Boundary | Contract |
| :--- | :--- |
| VS Code event handler | Wrapped in `guard()`; never rethrows |
| `PinManager` mutation | Returns `Result`; expected refusals are not exceptions |
| Pure function | May throw on invalid input; the caller validates first |
| Renderer | Catches per editor; one failure must not stop the rest |

---

## 5. Tests

| Rule | Detail |
| :--- | :--- |
| Where | Pure logic → `src/test/unit/`; anything with a document or file → `src/test/suite/` |
| Naming | Test title starts with its ID: `LT-03 does not orphan a merged line` |
| New behavior | Brings a test ID or extends an existing one, and the ID is named in the PR |
| Fixtures | Built at runtime in the OS temp directory; never commit a `.git` directory ([testing §4](testing.md#4-fixtures)) |
| Time | Injected clocks; never `sleep` to wait for a debounce |
| Failing on one platform | Do not skip. Path handling differences are real bugs |

A change that cannot be tested at any layer is a change that needs a design discussion first.

---

## 6. Commits

```
<type>(<scope>): <imperative summary>
```

| Part | Values |
| :--- | :--- |
| `type` | `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `chore` |
| `scope` | `pinManager`, `lineTracker`, `decorations`, `codelens`, `tree`, `branch`, `commands`, `config`, `docs`, `ci` |

```
fix(lineTracker): do not orphan a line merged by backspace

The removed span ended at (L, 0), which the overlap test treated as covering
line L. Line L survives the merge; only its newline is gone.

Refs: P1-05, LT-03
Docs: docs/architecture/line-tracking.md §3.1
```

Rules:

- Imperative subject, ≤ 72 characters, no trailing period.
- Body explains **why**, not what the diff shows.
- Reference the task and test IDs; reference the doc section when a rule is non-obvious.
- One logical change per commit. A rename plus a fix is two commits.

---

## 7. Branches

| Branch | Role |
| :--- | :--- |
| `main` | Released code only. Every merge runs the [release workflow](release.md) and publishes to the Marketplace |
| `development` | Integration branch. All work branches from it and merges back by pull request |
| `hotfix/<topic>` | Urgent fix branched from `main`; merged into `main`, then `main` is merged into `development` |

Nobody commits directly to `main` or `development`. CI rejects a pull request into `main` unless it comes
from `development` or `hotfix/*`. Pull requests into `main` are merged with a merge commit, never
squashed, so `main` never holds a commit that `development` lacks.

```
p1-05-line-tracker        # implementation task
fix/orphan-merge          # a defect
docs/phase-6              # documentation work
```

Prefix with the task ID when one exists, so the branch, the roadmap row, and the PR title all agree.

---

## 8. Pull Requests

| Guideline | Detail |
| :--- | :--- |
| Base branch | `development`. Only releases and hotfixes target `main` |
| Size | Under ~400 changed lines. Split behavior changes from refactors |
| One concern | A PR that renames files and changes behavior cannot be reviewed |
| Description | What the user sees, and why. Link the task and the spec |
| Drafts | Welcome; say what you are unsure about |
| Tests | Named by ID, and green in CI |
| Docs | Updated in the same PR as the behavior |
| Changelog | `Unreleased` entry for anything user-visible |

Checklist (also in the PR template):

- [ ] Matches the conventions above.
- [ ] Tests added or updated; IDs named.
- [ ] Documentation updated wherever behavior changed.
- [ ] Every new `docs/` file is listed in `docs/README.md`.
- [ ] `CHANGELOG.md` updated under `Unreleased` for user-visible changes.
- [ ] No new runtime dependency.
- [ ] If a pin-position rule changed, the invariant and its test are described in
      [`line-tracking.md`](../architecture/line-tracking.md).

---

## 9. When a Decision Record Is Required

Write an ADR in `docs/decisions/` before implementing, when the change alters any of:

| Alters | Example |
| :--- | :--- |
| An ownership rule | Letting the decoration layer write pins |
| The persisted schema | Adding a field, changing the key layout |
| A public identifier | Renaming a command or setting |
| The dependency policy | Adding a runtime package |
| A visible default | Changing the default decoration style |
| A supported platform | Dropping web support (already decided) |

Format: Context / Decision / Consequences / Alternatives rejected, one page maximum. Then add a row to
the [decision log](../decisions/README.md). The log is append-only: to reverse a decision, add a new row
that supersedes it rather than editing history.

Routine work — a bug fix, a test, a doc correction — needs no ADR. Do not write one to restate the
implementation.

---

## 10. Reviewing

Reviewers check, in this order:

1. **Correctness under the edge cases** in [line tracking §12](../architecture/line-tracking.md#12-blueprint-edge-cases-to-mechanism). A diff that handles the happy path is not reviewable alone.
2. **Ownership violations** — does any new code write pins outside `PinManager`?
3. **Determinism** — does the test pass twice in a row, on Windows?
4. **Docs** — does the referenced document still describe the code?
5. **Surface area** — a new setting or command is a permanent commitment.

Style disagreements that a linter can settle should be settled by the linter.

---

## 11. Zero-Dependency Rule

The runtime `dependencies` block stays empty. Development-only tooling — linting, the test harness,
packaging, documentation checks — is allowed and is not part of the shipped extension
([ADR-0001](../decisions/0001-zero-external-dependencies.md)).

Before adding a package, check [setup §7](setup.md#7-dependency-rules-in-practice): most wants are a
dozen lines of VS Code API or a pure function.

---

## 12. Documentation Checks

Two checks run in CI (the `Docs` job of
[`ci-implementation.yaml`](../../.github/workflows/ci-implementation.yaml)) and can be run locally:

```bash
node scripts/check-docs.mjs
npx --yes markdownlint-cli2@0.13.0
```

| Check | Fails when |
| :--- | :--- |
| `check-docs.mjs` | A relative link does not resolve; a `#anchor` does not match a heading; a Markdown file is not listed in [`docs/README.md`](../README.md); a `docs/` file lacks the header block; a file describing unbuilt behavior lacks a `Status: planned` banner; a status is written with a space instead of its hyphenated form; the noun "orphan" is applied to a file; the retired blueprint stub or its archive is missing |
| `markdownlint-cli2` | Style rules in `.markdownlint-cli2.jsonc` are violated |

`check-docs.mjs` uses only Node builtins, so it runs without `npm install`. This is deliberate: the
check must never depend on the extension's dependency tree (DEC-029).

Both checks are development-only and never ship in the `.vsix`
([ADR-0001](../decisions/0001-zero-external-dependencies.md)).

Fix a failure rather than disabling a rule. The only exemptions are the archived blueprint
(`docs/archive/`, excluded from linting), the downloaded editor under `.vscode-test/`, and the
`.github` templates, whose links resolve from the repository root rather than from `.github/`.

---

## 13. Definition of Done

A change is complete when all of the following hold:

- [ ] Tests pass at the right layer, with IDs named.
- [ ] The referenced specification matches the implementation. Behavior changes update their document
      in the same PR.
- [ ] `CHANGELOG.md` has an `Unreleased` entry for user-visible changes.
- [ ] No runtime dependency was added.
- [ ] The `PinPoint` output channel shows no new warnings during manual testing.
- [ ] For UI work: checked in light, dark, and high contrast.
- [ ] `node scripts/check-docs.mjs` and markdownlint pass.

---

## 14. Getting Help

- **Questions and design discussion:** GitHub Discussions.
- **Bugs:** issue template; include the environment details it asks for.
- **Security:** privately, per [SECURITY.md](../../SECURITY.md). Never a public issue.
- **Code of conduct concerns:** the address in [SUPPORT.md](../../SUPPORT.md).

Response is best-effort. A well-scoped PR with a failing test that demonstrates the bug gets attention
first.
