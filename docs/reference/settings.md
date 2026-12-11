# Settings Reference

**Purpose:** The canonical definition of every configuration key PinPoint contributes: type, default,
scope, effect, and when a change takes effect.
**Audience:** User and contributor.
**Source of truth:** this document, including the manifest block in §6. `package.json` must match it.
**Status:** all four keys are contributed, read through `src/config.ts`, and react live: changes to
`decorationStyle` recreate decoration types, changes to `showCodeLens` refresh the lens, and
`debounceMs` applies to the next scheduled redraw. `searchRadiusLines` is re-read per document through
`ConfigStore.searchRadiusFor`, so a multi-root workspace resolves it per folder.

There are four keys. Each exists because a real preference cannot be inferred:

| Need | Key |
| :--- | :--- |
| Some users do not want a CodeLens row above their code | `pinpoint.showCodeLens` |
| Some users want pins visible only in the gutter, or not at all in the editor | `pinpoint.decorationStyle` |
| Redraw latency is a trade-off between responsiveness and jank | `pinpoint.debounceMs` |
| How far to search for moved text is a workspace property | `pinpoint.searchRadiusLines` |

There is deliberately **no** setting for branch behaviour, storage location, or note formatting. Those
have one defensible answer each, and a setting would be a way for users to create states the test
matrix does not cover.

---

## 1. Summary

| Key | Type | Default | Range | Scope | Takes effect |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `pinpoint.showCodeLens` | `boolean` | `true` | — | `window` | Immediately |
| `pinpoint.decorationStyle` | `"full"` \| `"gutter"` \| `"none"` | `"full"` | — | `window` | Immediately |
| `pinpoint.debounceMs` | `number` | `75` | 0–2000 | `window` | Next redraw |
| `pinpoint.searchRadiusLines` | `integer` | `25` | 0–500 | `resource` | Next edit batch |

---

## 2. `pinpoint.showCodeLens`

| Field | Value |
| :--- | :--- |
| Type | `boolean` |
| Default | `true` |
| Scope | `window` |
| Effect | When `false`, `PinCodeLensProvider` returns `[]` and no lens row is rendered. Pinning remains available from the keybinding, the gutter hover, and the tree. |
| Change handling | Fires `onDidChangeCodeLenses` immediately; the lens row appears or disappears without a reload |

```json
"pinpoint.showCodeLens": {
  "type": "boolean",
  "default": true,
  "scope": "window",
  "markdownDescription": "Show the **Pin line** CodeLens above the cursor line.",
  "order": 1
}
```

This is separate from `decorationStyle` because the CodeLens is the only affordance that consumes an
extra visual row; users who dislike it often still want the gutter icons.

---

## 3. `pinpoint.decorationStyle`

| Field | Value |
| :--- | :--- |
| Type | `string`, enum |
| Values | `full`, `gutter`, `none` |
| Default | `full` |
| Scope | `window` |
| Change handling | Disposing the old types and creating the new ones removes the old decorations in the same turn, and every visible editor is re-rendered immediately rather than waiting for the debounce |

| Value | Gutter icons | Line highlight | Note suffix | Active-line hint |
| :--- | :--- | :--- | :--- | :--- |
| `full` | yes | yes | yes | yes |
| `gutter` | yes | no | no | yes |
| `none` | no | no | no | no |

`none` does not disable the feature: pins keep tracking, the tree keeps listing them, and CodeLens
keeps working per `showCodeLens`. It exists for users who want zero editor visual noise and for clean
screenshots.

The full matrix is in [visual layer §7](../architecture/visual-layer.md#7-decoration-style-setting).

---

## 4. `pinpoint.debounceMs`

| Field | Value |
| :--- | :--- |
| Type | `number` |
| Default | `75` |
| Minimum | `0` |
| Maximum | `2000` |
| Scope | `window` |
| Effect | Delay after the last trigger before decorations are recomputed for a document. Coalesces one entry per document, not per keystroke. |
| Change handling | The scheduler reads the new value on the next schedule; an in-flight timer keeps its original delay |

| Value | Behaviour | Use when |
| :--- | :--- | :--- |
| `0` | One render on the next timer tick, so effectively every batch | Debugging redraw logic; expect visible cost on large files |
| `75` (default) | One render 75 ms after typing pauses | Normal use |
| `500` | Very relaxed redraw | Very large files, or a slow machine |

Values outside 0–2000 are clamped and a warning is logged to the `PinPoint` output channel. The
setting never causes a crash or an unbounded delay.

---

## 5. `pinpoint.searchRadiusLines`

| Field | Value |
| :--- | :--- |
| Type | `integer` |
| Default | `25` |
| Minimum | `0` |
| Maximum | `500` |
| Scope | `resource` |
| Effect | How many lines above and below the expected position reconciliation searches for `textPreview` ([line tracking §5](../architecture/line-tracking.md#5-reconciliation)) |
| Change handling | Read at the start of each batch; already-orphaned pins are **not** retroactively re-anchored by a change |

| Value | Behaviour |
| :--- | :--- |
| `0` | Only the exact expected line is checked. Formatting-driven moves become orphaned instead of re-anchored |
| `25` (default) | Covers a typical reformat or a small cut/paste |
| `500` | Aggressive; also increases the cost per batch and the chance of matching a duplicate line |

Scope is `resource`, not `window`: reconciliation is a property of a codebase. A generated file and a
hand-written file in the same workspace can reasonably want different radii, and multi-root workspaces
resolve the setting per folder.

The cost model is in [line tracking §5.5](../architecture/line-tracking.md#55-complexity). The
interaction with the 50,000-line guard is in
[line tracking §9.3](../architecture/line-tracking.md#93-performance-guard).

---

## 6. Manifest Block

This is the canonical `contributes.configuration` object. `package.json` must match it exactly; if it
does not, the manifest is wrong.

```json
"configuration": {
  "title": "PinPoint",
  "properties": {
    "pinpoint.showCodeLens": {
      "type": "boolean",
      "default": true,
      "scope": "window",
      "order": 1,
      "markdownDescription": "Show the **Pin line** CodeLens above the cursor line. Pinning stays available from the keybinding, the gutter, and the PinPoint view."
    },
    "pinpoint.decorationStyle": {
      "type": "string",
      "enum": ["full", "gutter", "none"],
      "enumDescriptions": [
        "Gutter icons, line highlight, notes, and the active-line hint.",
        "Gutter icons and the active-line hint only.",
        "No editor decorations. Pins are still tracked and listed in the PinPoint view."
      ],
      "default": "full",
      "scope": "window",
      "order": 2,
      "markdownDescription": "How much PinPoint draws in the editor."
    },
    "pinpoint.debounceMs": {
      "type": "number",
      "default": 75,
      "minimum": 0,
      "maximum": 2000,
      "scope": "window",
      "order": 3,
      "markdownDescription": "Delay in milliseconds before redrawing pin decorations after an edit. `0` redraws immediately and can feel heavy on large files."
    },
    "pinpoint.searchRadiusLines": {
      "type": "integer",
      "default": 25,
      "minimum": 0,
      "maximum": 500,
      "scope": "resource",
      "order": 4,
      "markdownDescription": "How many lines above and below a pin to search when its text has moved. Higher values recover more pins after large reformats, at a small cost per edit."
    }
  }
}
```

---

## 7. Reading and Precedence

| Rule | Detail |
| :--- | :--- |
| Read once | Values are read at activation into a typed `Config` object; handlers read that object rather than calling `getConfiguration()` per keystroke |
| Refresh | `onDidChangeConfiguration` re-reads when `affectsConfiguration('pinpoint')` is true, mutates the same `Config` object in place and emits the changed keys |
| Resource radius | `ConfigStore.searchRadiusFor(uri)` re-reads only `searchRadiusLines` for that document, at the start of an edit batch, so multi-root folders can differ |
| Precedence | VS Code's own resolution applies: folder > workspace > user for `resource` scope; workspace > user for `window` scope |
| Multi-root | `searchRadiusLines` may differ per folder. The other three are window-wide by definition |
| Unknown keys | Ignored. A future key must not break an older build |
| Removed keys | Ignored, not migrated; settings are not user data the way pins are |

Runtime validation, applied after reading:

| Setting | Invalid value | Handling |
| :--- | :--- | :--- |
| `debounceMs` | Non-finite, negative, or > 2000 | Clamp to 0–2000; log once per distinct message |
| `debounceMs` | `NaN` or a string | Use the default `75`; log |
| `searchRadiusLines` | Non-integer, negative, or > 500 | Clamp and round; log once per distinct message |
| `decorationStyle` | Not one of the three values | Use `full`; log once per distinct message |
| `showCodeLens` | Not a boolean | Use `true`; log once per distinct message |

Clamping is deliberately silent to the user beyond the log: a settings modal warning for a value the
user typed once into `settings.json` would nag on every window.

---

## 8. What Is Not a Setting

| Not configurable | Why |
| :--- | :--- |
| Storage location | `workspaceState` is the only per-workspace store that needs no filesystem permissions ([ADR-0002](../decisions/0002-workspacestate-over-globalstate.md)) |
| Branch detection mode | Reading `.git/HEAD` is the design ([ADR-0003](../decisions/0003-standalone-git-over-git-extension-api.md)); an option would multiply the test matrix |
| Note format or tag vocabulary | Notes are plain text and tags are free-form words; neither has anything to configure ([data model §1.1](../architecture/data-model.md#11-field-rules)) |
| Colour of decorations | Theme colours are not user choices; hard-coded overrides break contrast ([visual layer §8](../architecture/visual-layer.md#8-theme-and-contrast)) |
| Storage budget | Self-imposed and fixed until measured ([data model §5](../architecture/data-model.md#5-storage-budget)) |

---

## 9. Test Mapping

| Setting | Verifying test |
| :--- | :--- |
| `showCodeLens` | UI-06 |
| `decorationStyle` | UI-05 |
| `debounceMs` | UI-08 |
| `searchRadiusLines` | LT-11 (outside the radius → orphaned) |
