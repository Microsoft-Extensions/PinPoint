# ADR 0008: Marketplace Extension Identifier

**Purpose:** Records the unique VS Code extension identifier used for the PinPoint Marketplace release.
**Status:** Accepted — 2026-12-22.
**Audience:** Contributors.
**Source of truth:** This ADR for the identifier; `package.json` for the manifest value.

---

## Context

The Marketplace rejected the initial `ShivamParab.pinpoint` publication because the extension name
`pinpoint` already exists. The public extension identifier is the publisher and package name together;
changing only the display name would not resolve the collision.

## Decision

Use `pin-point-snippets` as the package name, making the Marketplace identifier
`ShivamParab.pin-point-snippets`. Keep the Marketplace display name `PinPoint`. Command IDs, setting
keys, repository name, and source module names remain unchanged.

## Consequences

- The Marketplace identifier is `ShivamParab.pin-point-snippets`.
- The package name and generated `.vsix` filenames use `pin-point-snippets`.
- Users continue to see the product as **PinPoint**.

## Alternatives rejected

| Alternative | Why not |
| :--- | :--- |
| Keep `pinpoint` | The Marketplace rejected it as already taken. |
| Change only the display name | Display names do not change the conflicting package identifier. |
| Change the publisher ID | The publisher ID is already selected and is independent of the name collision. |
