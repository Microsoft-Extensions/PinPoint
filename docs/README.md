# PinPoint Documentation

**Purpose:** Index of every PinPoint document, its audience, and current state.
**Audience:** Everyone.
**Source of truth:** This index.

> Any file under `docs/` that is missing from this index fails the documentation audit in
> `scripts/check-docs.mjs`.

---

## Start here

| You are… | Read in this order |
| :--- | :--- |
| **A user** | [`../README.md`](../README.md) → [User guide](guides/user-guide.md) → [Troubleshooting](guides/troubleshooting.md) → [Known limitations](guides/known-limitations.md) |
| **A contributor** | [`../README.md`](../README.md) → [Glossary](glossary.md) → [Architecture overview](architecture/overview.md) → [Setup](development/setup.md) → [Contributing](development/contributing.md) |
| **Evaluating the design** | [Architecture overview](architecture/overview.md) → [Data model](architecture/data-model.md) → [Line tracking](architecture/line-tracking.md) → [Decision records](decisions/) → [Implementation plan](roadmap/implementation-plan.md) |
| **Planning the work** | [Implementation plan](roadmap/implementation-plan.md) |

---

## Index

Every document below is **Written**: it describes implemented behavior, or — where the status banner
says so — an explicitly planned process such as the release. There are no stubs left.

| Status | Meaning |
| :--- | :--- |
| **Written** | Complete; describes the behavior in the header's *Source of truth* |
| **Stub** | Placeholder kept so a link resolves; none remain |

### Root

| Document | Audience | Status | Description |
| :--- | :--- | :--- | :--- |
| [`../README.md`](../README.md) | User | Written | Pitch, animated demo, features, install, quick start, commands, settings, docs map |
| [`../CHANGELOG.md`](../CHANGELOG.md) | Both | Written | Keep-a-Changelog history; `Unreleased` seeded from the roadmap |
| [`../LICENSE`](../LICENSE) | Both | Written | MIT |
| [`../SECURITY.md`](../SECURITY.md) | Both | Written | Supported versions, private reporting, security scope |
| [`../SUPPORT.md`](../SUPPORT.md) | User | Written | Where to ask questions vs. file bugs; required diagnostics |
| [`../CODE_OF_CONDUCT.md`](../CODE_OF_CONDUCT.md) | Both | Written | Contributor Covenant v2.1 |
| [`../AGENTS.md`](../AGENTS.md) | Contributor | Written | Instructions for AI coding agents: branch model, commands, hard rules, project skill index |
| [`../CLAUDE.md`](../CLAUDE.md) | Contributor | Written | Claude Code entry point; imports `AGENTS.md` |

### Meta

| Document | Audience | Status | Description |
| :--- | :--- | :--- | :--- |
| [`glossary.md`](glossary.md) | Both | Written | Normative definitions; `orphaned` vs `missing-file` |
| [`assets/diagrams/README.md`](assets/diagrams/README.md) | Contributor | Written | Diagram placement policy; when an exported asset is allowed |
| [`../docs/VS Code Line Pinning Extension Architecture and Implementation Plan.md`](VS%20Code%20Line%20Pinning%20Extension%20Architecture%20and%20Implementation%20Plan.md) | Contributor | Written | Retired blueprint; redirect map to the split documents |
| [`PinPoint Documentation Suite Plan.md`](PinPoint%20Documentation%20Suite%20Plan.md) | Contributor | Written | Historical phased plan for creating the documentation suite |
| [`PinPoint Implementation Plan.md`](PinPoint%20Implementation%20Plan.md) | Contributor | Written | Historical phase and release-readiness plan for the implementation |
| [`archive/original-blueprint.md`](archive/original-blueprint.md) | Contributor | Archive | Historical blueprint, preserved verbatim; not authoritative |

### Architecture

| Document | Audience | Status | Description |
| :--- | :--- | :--- | :--- |
| [`architecture/overview.md`](architecture/overview.md) | Contributor | Written | Component map, event flow, activation order, failure containment |
| [`architecture/data-model.md`](architecture/data-model.md) | Contributor | Written | `Pin`, per-folder storage schema, identity rules, migrations, size budget |
| [`architecture/line-tracking.md`](architecture/line-tracking.md) | Contributor | Written | Position mapping, `covered` predicate, reconciliation, undo, invariants, test matrix |
| [`architecture/branch-isolation.md`](architecture/branch-isolation.md) | Contributor | Written | `workspace.fs` resolution, worktrees, detached HEAD, watcher fallbacks, security scope |
| [`architecture/visual-layer.md`](architecture/visual-layer.md) | Contributor | Written | Decoration types, gutter assets, CodeLens, scheduler, theme and perf budgets |
| [`architecture/treeview.md`](architecture/treeview.md) | Contributor | Written | Tree model, status rendering, refresh, reveal, badge, accessibility |

### Reference

| Document | Audience | Status | Description |
| :--- | :--- | :--- | :--- |
| [`reference/commands.md`](reference/commands.md) | User + Contributor | Written | Command IDs, arguments, preconditions, notifications, context keys |
| [`reference/settings.md`](reference/settings.md) | User + Contributor | Written | Canonical configuration schema, defaults, scopes, clamping |
| [`reference/contributions.md`](reference/contributions.md) | Contributor | Written | Manifest surface: identity, commands, menus, views, capabilities |
| [`reference/internal-api.md`](reference/internal-api.md) | Contributor | Written | Module contracts, pure test seams, event ordering, disposal order |

### Guides

| Document | Audience | Status | Description |
| :--- | :--- | :--- | :--- |
| [`guides/user-guide.md`](guides/user-guide.md) | User | Written | Pinning, finding pins, notes, branch profiles, recovery, storage |
| [`guides/troubleshooting.md`](guides/troubleshooting.md) | User | Written | Symptom → cause → fix across editing, branches, visuals, storage, platform |
| [`guides/known-limitations.md`](guides/known-limitations.md) | User + Contributor | Written | 39 documented limits in six categories, plus what is *not* a limitation |

### Development

| Document | Audience | Status | Description |
| :--- | :--- | :--- | :--- |
| [`development/setup.md`](development/setup.md) | Contributor | Written | Prereqs, first run, debug config, logs, workspace shapes |
| [`development/testing.md`](development/testing.md) | Contributor | Written | 44 test IDs across the LT/FS/BR/UI/TV matrices plus the out-of-matrix suites, fixtures, determinism, manual QA, CI |
| [`development/release.md`](development/release.md) | Contributor | Written | Semver policy, packaging, publish, verification, rollback |
| [`development/contributing.md`](development/contributing.md) | Contributor | Written | Doc and code conventions, commits, ADR threshold, review, DoD |

### Roadmap & decisions

| Document | Audience | Status | Description |
| :--- | :--- | :--- | :--- |
| [`roadmap/implementation-plan.md`](roadmap/implementation-plan.md) | Contributor | Written | Task roadmap with spec links, tests, exit criteria, corrections |
| [`decisions/0001-zero-external-dependencies.md`](decisions/0001-zero-external-dependencies.md) | Contributor | Written | Runtime dependency policy, enforcement, rejected alternatives |
| [`decisions/README.md`](decisions/README.md) | Contributor | Written | Decision log: every accepted decision, rejected options, and rationale |
| [`decisions/0002-workspacestate-over-globalstate.md`](decisions/0002-workspacestate-over-globalstate.md) | Contributor | Written | Storage choice, costs, rejected stores |
| [`decisions/0003-standalone-git-over-git-extension-api.md`](decisions/0003-standalone-git-over-git-extension-api.md) | Contributor | Written | Branch resolution approach and its trade-offs |
| [`decisions/0004-codelens-for-pin-action.md`](decisions/0004-codelens-for-pin-action.md) | Contributor | Written | Click-to-pin mechanism; why gutter clicks are impossible |
| [`decisions/0005-decoration-debounce.md`](decisions/0005-decoration-debounce.md) | Contributor | Written | Redraw batching; why not rAF, throttle, or save-only |
| [`decisions/0006-branch-keying-in-multi-root.md`](decisions/0006-branch-keying-in-multi-root.md) | Contributor | Written | Per-folder branch keying: full ADR (DEC-005) |
| [`decisions/0007-user-editable-pin-tags.md`](decisions/0007-user-editable-pin-tags.md) | Contributor | Written | User-editable pin tags and tag groups: full ADR (DEC-030) |
| [`decisions/0008-marketplace-extension-identifier.md`](decisions/0008-marketplace-extension-identifier.md) | Contributor | Written | Marketplace extension identifier after the original name collision (DEC-032) |
| [`decisions/0009-marketplace-listing-title.md`](decisions/0009-marketplace-listing-title.md) | Contributor | Written | Unique Marketplace listing title while retaining PinPoint branding (DEC-033) |

### Project files

| Document | Audience | Status | Description |
| :--- | :--- | :--- | :--- |
| [`../.github/ISSUE_TEMPLATE/bug_report.yml`](../.github/ISSUE_TEMPLATE/bug_report.yml) | User | Written | Bug report form with diagnostics fields |
| [`../.github/ISSUE_TEMPLATE/feature_request.yml`](../.github/ISSUE_TEMPLATE/feature_request.yml) | User | Written | Feature request form |
| [`../.github/PULL_REQUEST_TEMPLATE.md`](../.github/PULL_REQUEST_TEMPLATE.md) | Contributor | Written | PR checklist including "docs updated" |
| [`../scripts/check-docs.mjs`](../scripts/check-docs.mjs) | Contributor | Written | Dependency-free checks: links, anchors, index, headers, terminology |
| [`../.github/workflows/ci-implementation.yaml`](../.github/workflows/ci-implementation.yaml) | Contributor | Written | CI: branch policy, lint, tests on three OSes, packaging, documentation structure and Markdown style, SonarQube, Semgrep |
| [`../.github/workflows/release.yaml`](../.github/workflows/release.yaml) | Contributor | Written | On merge to `main`: package, publish to the Marketplace, tag, GitHub release |
| [`../.markdownlint-cli2.jsonc`](../.markdownlint-cli2.jsonc) | Contributor | Written | Lint configuration and documented exemptions |
