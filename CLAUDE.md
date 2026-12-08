# CLAUDE.md

The project instructions for every agent live in `AGENTS.md`, imported here so there is one copy:

@AGENTS.md

## Claude Code notes

- Project skills in `.claude/skills/` load automatically; invoke them by name (for example
  `/pinpoint-feature`).
- Start new work with `git switch dev && git pull && git switch -c <type>/<topic>`.
- Do not push to `main` or `dev`, and do not open a PR into `main` unless the task is a release.
