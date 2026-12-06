# Diagram Assets

**Purpose:** Decide where diagrams live so there is exactly one editable copy of each.
**Audience:** Contributor.
**Source of truth:** this file.

## Policy: diagrams live inline

Architecture diagrams are written as Mermaid code blocks **inside the document that explains them** —
currently in [`../architecture/overview.md`](../../architecture/overview.md). That gives:

- one editable source, with no copy to drift out of sync;
- diffs in the same review as the prose they illustrate;
- rendering on GitHub and in VS Code's Markdown preview without an export step.

Do **not** duplicate a diagram into this directory as a `.mmd` file. A second copy is a second thing
to forget.

## When to add a file here

Add an asset only when it cannot be expressed as inline Mermaid:

| Asset | Naming | Used by |
| :--- | :--- | :--- |
| Screenshots of the gutter, CodeLens, or sidebar | `ui-<area>-<state>.png` | README, user guide |
| Short screen recordings | `demo-<workflow>.gif` | README |
| Exported diagrams for the Marketplace listing, where Mermaid does not render | `<diagram>-<version>.svg` | Marketplace description only |

Screenshots must be captured in a default light and dark theme pair for anything colour-dependent,
because decoration contrast is theme-sensitive.

## Rules

1. Inline Mermaid is the source of truth; an exported SVG is a build artifact and is regenerated, not
   edited.
2. Screenshots show real PinPoint output, never mockups. A mockup documents a design that may never
   ship.
3. Redact absolute paths, usernames, and file contents before committing an image.
4. Reference every asset by relative path so it renders both on GitHub and in a local checkout.
