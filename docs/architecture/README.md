# Architecture documentation — index

This folder is an **index plus dated assessments**. It does not restate facts
or narrative that already live elsewhere (CLAUDE.md "Two documentation
surfaces"; [ADR 0002](../adr/0002-wiki-facts-openspec-changes.md)).

| Need | Go to |
|---|---|
| Facts: IPC commands, DTOs, vault layout, config keys, concurrency rules | [vault/wiki/index.md](../../vault/wiki/index.md) |
| Narrative: stack, repo layout, UI architecture, roadmap, rationale | [architecture.md](../../architecture.md) |
| Decisions that outlive one change | [docs/adr/](../adr/README.md) |
| Proposals not yet implemented | [docs/design/](../design/) (e.g. `engine-daemon.md`) |
| Requirement baseline | [docs/requirements/](../requirements/README.md) |
| Test strategy | [docs/testing/](../testing/README.md) |

## Assessments

Point-in-time reviews of the architecture and code quality. They are evidence
for planning OpenSpec changes, not a source of truth; re-verify a finding
against the code before acting on it.

- [assessment-2026-11-26.md](assessment-2026-11-26.md) — brownfield analysis
  for the AI development-framework migration (architecture, quality, security,
  performance, doc drift).
- [../code-review-2026-10-13.md](../code-review-2026-10-13.md) — earlier full
  review that defined the F/H/M/L/B finding IDs.

## Adding an assessment

Name it `assessment-YYYY-MM-DD.md`. Give every finding a `path:line`, a
severity, and whether it was verified by reading the code or inferred. When a
finding becomes work, open an OpenSpec change that names the finding ID.
