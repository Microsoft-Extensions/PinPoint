---
name: pinpoint-command-or-setting
description: Checklist for adding or changing a PinPoint command, menu entry, keybinding, view, or pinpoint.* configuration setting - every place the identifier must appear (package.json contributes, src, docs/reference, tests, CHANGELOG) and when an ADR is required. Use whenever package.json "contributes" changes.
---

# Add or change a command or setting

A command ID or setting key is a public contract: renaming or removing one is a **major** version bump
and needs an ADR first (`docs/development/contributing.md` §9). Adding one is a **minor** bump.

## Command

1. `package.json` → `contributes.commands`: `command` `pinpoint.<verb>`, `title`, `category: "PinPoint"`,
   optional `icon` codicon.
2. Menus (`contributes.menus`): tree item actions use `view == pinpointExplorer` with the `viewItem`
   regex already used there. Hide arguments-only commands from the palette with `"when": "false"` under
   `commandPalette`.
3. Register in `src/commands/index.ts`, following the existing handlers: check preconditions first
   (read-only, untitled, outside workspace — reuse `READ_ONLY_MESSAGE`, `UNTITLED_MESSAGE`,
   `OUTSIDE_WORKSPACE_MESSAGE`), mutate only through `PinManager`, return its `Result`.
4. Docs: add a section to `docs/reference/commands.md` (inventory row, preconditions, effects,
   notifications) and the manifest row in `docs/reference/contributions.md` §3/§4.
5. Test in `src/test/suite/commands.test.ts`.

## Setting

1. `package.json` → `contributes.configuration.properties`: key `pinpoint.<camelCase>`, `type`, `default`,
   `scope` (`window` or `resource`), `order`, `markdownDescription`, and `minimum`/`maximum` or `enum` +
   `enumDescriptions`.
2. Read it only through `src/config.ts`; clamp out-of-range values there, matching existing settings.
3. React to changes via the existing configuration-change handler; do not add a second listener.
4. Docs: a section in `docs/reference/settings.md` (default, scope, clamping), the manifest block in
   §6, the test mapping in §9, and the user-facing mention in `README.md` and
   `docs/guides/user-guide.md` if users set it.
5. Test in `src/test/suite/config.test.ts`.

## Both

- The identifier is copy-exact in every file. Check with:

  ```bash
  git grep -n "pinpoint\.<name>"
  ```

- `CHANGELOG.md` entry under `## [Unreleased]`.
- Changing a visible default needs an ADR.
- Run the verify block from skill `pinpoint-feature`.
