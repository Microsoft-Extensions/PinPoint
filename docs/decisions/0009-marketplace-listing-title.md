# ADR 0009: Marketplace Listing Title

**Purpose:** Records the Marketplace listing title used for the PinPoint extension.
**Status:** Accepted — 2026-12-22.
**Supersedes:** The display-name portion of DEC-032; the package identifier in ADR-0008 is unchanged.
**Audience:** Contributors.
**Source of truth:** This ADR for the listing title; `package.json` for the manifest value.

---

## Context

The Marketplace rejected `PinPoint` as the extension display name because that title is already
taken. The product and repository continue to use the name PinPoint, but the Marketplace requires a
unique listing title.

## Decision

Use `Pin Point Snippets` as the Marketplace display name. Keep the product branding, repository name,
publisher ID, extension identifier, commands, and settings unchanged.

## Consequences

- The Marketplace listing title is **Pin Point Snippets**.
- The extension remains identified by `ShivamParab.pin-point-snippets`.
- The source repository and product documentation continue to call the product PinPoint.

## Alternatives rejected

| Alternative | Why not |
| :--- | :--- |
| Keep `PinPoint` as the Marketplace title | The Marketplace rejected it as already taken. |
| Change the extension identifier again | The selected identifier is already unique and does not need to change. |
| Rename the product and repository | Unnecessary; the conflict is only with the Marketplace listing title. |
