# ADR 0007: User-editable Pin Tags

**Purpose:** Records why the reserved `tags` field becomes user-editable, and the commands that use it.
**Status:** Accepted — 2026-12-08
**Supersedes:** the "reserved, no UI" rule for `tags` in data model §1.1 and correction C5.
**Audience:** Contributors.
**Source of truth:** This ADR for the decision; [`data-model.md`](../architecture/data-model.md) for
the field rules and [`commands.md`](../reference/commands.md) for the command contracts.

---

## Context

Users asked for "named sets": a way to group related places in the code (a review checklist, the files
touched by a release) and open them together. Extensions that save and restore sets of editor tabs
already exist, and they work on whole files, which is outside PinPoint's purpose of marking lines.

PinPoint already has the right shape for this. Every `Pin` can carry `tags?: string[]`, which is
validated on load (at most 10 tags, each at most 32 characters) and preserved on round-trip, but no
command writes it and nothing displays it.

## Decision

1. Tags become user-editable through a new command, `pinpoint.setTags`. It follows the contract of
   `pinpoint.setNote` (cursor line or tree node, read-only and budget checks).
2. Input is normalized by the pure function `parseTags` in `src/tags.ts`: split on commas and
   whitespace, strip a leading `#`, lowercase, remove duplicates. Inputs over the existing limits are
   rejected, never truncated.
3. A later change adds a tag group to the **Pins** view and a command, `pinpoint.openTag`, that opens
   every file holding a pin with that tag and jumps to the first one.
4. Tags belong to pins, so they follow the active branch profile like every other pin field. There is
   no cross-branch tag view and no setting.

The persisted schema does not change: the field, its limits and its round-trip behavior already
exist, so `STATE_VERSION` stays `1.0.0` and no migration is needed.

## Consequences

- Two new command IDs, `pinpoint.setTags` and `pinpoint.openTag`, become part of the public contract.
- The tag limits move to `src/tags.ts` so the decoder and the command share one definition.
- Documents that described tags as reserved are updated in the same change.

## Alternatives

| Alternative | Why not |
| :--- | :--- |
| Named sets of editor tabs, independent of pins | Already covered by other extensions; works on files, not lines; a second concept in a line-pin tool |
| Tab sets linked to Git branches | Requires checking out branches from the sidebar, which risks uncommitted work |
| Free-form tags without normalization | `Review` and `#review` would become two groups that look identical in the tree |
