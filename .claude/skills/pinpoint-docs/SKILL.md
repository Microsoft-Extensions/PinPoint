---
name: pinpoint-docs
description: Rules and checks for editing PinPoint documentation - header block, status banners, index coverage in docs/README.md, normative glossary terms, Mermaid diagrams, and writing an ADR plus decision-log row. Use when creating or editing any Markdown file in this repo or recording a design decision.
---

# PinPoint documentation

Source of truth: `docs/development/contributing.md` §3, §9 and §12.

## Every file under `docs/`

1. Opens with a header block within its first 14 lines:

   ```markdown
   **Purpose:** …
   **Audience:** …
   **Source of truth:** src/… (or "planned")
   ```

2. Unbuilt behavior carries `> Status: planned — specifies behavior not yet implemented.` Replace it
   with the source path once the code exists.
3. Is linked from `docs/README.md`. So is every new Markdown file at the repository root or under
   `.github/`.
4. One concept per file, 150–400 lines, relative links only, Mermaid diagrams inline.
5. Command IDs, setting keys, and class names are copy-exact with the source.
6. Never edit `docs/archive/`.

## Terminology

`docs/glossary.md` is normative. A pin whose line was lost is `orphaned`; a pin whose file is gone has
status `missing-file`. The checker rejects mixing them.

## ADR

Required before implementing a change to an ownership rule, the persisted schema, a public identifier,
the dependency policy, a visible default, or a supported platform. Not for routine fixes.

1. Copy the shape of an existing ADR in `docs/decisions/` to `docs/decisions/NNNN-<slug>.md` (next
   number). Sections: Context / Decision / Consequences / Alternatives rejected. One page.
2. Add a `DEC-NNN` row to `docs/decisions/README.md`. The log is append-only: to reverse a decision, add
   a row that supersedes it.
3. List the new file in `docs/README.md`.

## Check

```bash
node scripts/check-docs.mjs
npx --yes markdownlint-cli2@0.13.0
```

Fix the failure; do not disable a rule. `check-docs.mjs` must stay dependency-free (Node builtins only).
