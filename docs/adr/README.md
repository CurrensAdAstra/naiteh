# Architecture Decision Records

Short records of decisions that outlive a single change, or that reverse an
earlier one. A decision local to one change stays in that change's
`openspec/changes/<name>/design.md`; large proposals stay in `docs/design/`
and get an ADR only when adopted.

ADRs hold the *why*. Facts that result from the decision (IPC shapes, config
keys, file layout) go to `vault/wiki/`, and the ADR links there.

## Rules

- File name: `NNNN-kebab-title.md`, numbered in order, never renumbered.
- Copy [0000-template.md](0000-template.md).
- Status: `Proposed` → `Accepted` → (`Superseded by NNNN` | `Deprecated`).
  Do not rewrite an accepted ADR's decision; write a new ADR that supersedes it.
- "Retroactive" ADRs record decisions already in the code; they cite the
  commits and documents where the decision was made.

## Index

| # | Title | Status |
|---|---|---|
| [0001](0001-adopt-ai-development-framework.md) | Adopt the AI development framework (OpenSpec, TDD, ADR, cross-model review, CI) | Accepted |
| [0002](0002-wiki-facts-openspec-changes.md) | The wiki owns facts; OpenSpec owns changes and requirements | Accepted |
| [0003](0003-cross-model-review.md) | Role-based agent assignment and cross-model code review | Accepted |
| [0004](0004-ai-note-url-must-match-base-url.md) | AI note `url:` must match the configured base URL (retroactive, F4) | Accepted |
| [0005](0005-search-content-cache-in-memory.md) | Search content cache is memory-only (retroactive, F5b) | Accepted |
| [0006](0006-app-lock-is-access-control-not-encryption.md) | App lock is access control, not encryption (retroactive) | Accepted |
