# Changelog

All notable user-visible changes to PinPoint are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[semantic versioning](docs/development/release.md#1-versioning-policy).

## [Unreleased]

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

### Fixed

- Notes render at the end of the pinned line instead of before its code.
- Pin icons use a dark-grey variant on light themes, where the light-grey artwork was hard to see.
- A **Pins** row for a pin that was just removed no longer shows Remove and Edit buttons that do
  nothing.
