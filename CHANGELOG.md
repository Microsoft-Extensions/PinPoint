# Changelog

All notable user-visible changes to PinPoint are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[semantic versioning](docs/development/release.md#1-versioning-policy).

## [1.0.1] - 2026-12-23

### Changed

- Improved the Marketplace README with an animated PinPoint demonstration and complete installation
  instructions.
- Added logo for Marketplace.

## [1.0.0] - 2026-12-22

### Added

- Pin and unpin any line from the keyboard (`Ctrl+Alt+P` / `Cmd+Alt+P`), the command palette, or the
  **Pin line** CodeLens.
- Pins follow their line through insertions, deletions, formatting, and cut/paste.
- Separate pin profiles per Git branch, with a `default` profile for folders without Git.
- Pins follow renamed files; pins in deleted files are marked `missing-file`.
- Gutter icons, line highlight, and end-of-line notes, controlled by `pinpoint.decorationStyle`.
- **Pins** view in the activity bar with jump, note, remove, reveal, and refresh actions.
- Settings `pinpoint.showCodeLens`, `pinpoint.decorationStyle`, `pinpoint.debounceMs`, and
  `pinpoint.searchRadiusLines`.
- Read-only mode when stored data was written by a newer version.
- **PinPoint: Set Tags** (`pinpoint.setTags`) adds tags to a pin from the palette or the **Pins** view;
  tags show in the pin tooltip.

### Changed

- The Marketplace listing uses the title **Pin Point Snippets** and the identifier
  `ShivamParab.pin-point-snippets`; the product remains PinPoint.
- Pin icons are redrawn as a round-headed pin with a quarter-arc highlight cut through the head.
  Active pins are blue, so they are not mistaken for breakpoints, and orphaned or `missing-file` pins
  are amber with a diagonal gap through the head, so the states differ by colour and silhouette. Each
  icon has a darker variant for light themes.

### Fixed

- Pins on lines longer than 200 characters are re-anchored after a move, undo, or branch switch
  instead of being orphaned.
- Edits to a file that was closed and reopened are tracked again instead of being ignored until its
  version number caught up.
- Pins changed while a save was in progress are saved too, and a failed save is retried.
- A corrupt pin store is never overwritten unless its backup copy was written first.
- Removing a workspace folder updates the **Pins** view's empty state and hides that folder's
  decorations.
- A slow branch lookup that finishes after a newer one can no longer switch pins to the old
  branch's profile.
- Notes render at the end of the pinned line instead of before its code.
- A **Pins** row for a pin that was just removed no longer shows Remove and Edit buttons that do
  nothing.
