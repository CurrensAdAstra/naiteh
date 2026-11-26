# 0002. The wiki owns facts; OpenSpec owns changes and requirements

- Status: Accepted
- Date: 2026-11-26
- Deciders: project owner; Claude Code (Lead Architect)
- Related: `CLAUDE.md` "Two documentation surfaces", [0001](0001-adopt-ai-development-framework.md)

## Context

`CLAUDE.md` makes `vault/wiki/` the single source of truth for facts (IPC
signatures, schemas, vault layout, config keys). OpenSpec's archive/sync step
merges delta specs into `openspec/specs/`, which by default describes "current
system behaviour" — the same job. The migration also requested
`docs/architecture/` and `docs/requirements/`, which could duplicate
`architecture.md` and the wiki. Several surfaces describing the same facts
would drift (the assessment already found two internal wiki contradictions).

## Decision

| Surface | Owns | Must not contain |
|---|---|---|
| `vault/wiki/` | Facts: IPC, DTOs, layout, config, concurrency rules | Plans, rationale |
| `openspec/changes/<name>/` | One change's proposal, delta requirements, design, tasks, reviews | — |
| `openspec/specs/` | Requirements (SHALL) and scenarios accumulated from archived changes | Restated wiki facts (link instead) |
| `architecture.md` | Narrative, stack, layout, roadmap, rationale | — |
| `docs/architecture/` | Index + dated assessments | Copies of `architecture.md` |
| `docs/requirements/` | Recovered baseline (reference, not normative) | — |
| `docs/adr/` | Cross-change decisions | Facts (link the wiki) |

A change that alters a fact has a task to update the wiki page; archive checks
it. When surfaces disagree on a fact, the wiki wins.

## Alternatives considered

- **Move facts into `openspec/specs/`** — would rewrite the established
  documentation system and the code comments that point to wiki pages.
- **Leave `openspec/specs/` unused** — loses accumulated acceptance criteria.

## Consequences

- `openspec/config.yaml` context and rules encode this split.
- `scripts/check-ipc-wiki.mjs` mechanically checks one slice of it (every
  registered command documented).
- The requirement baseline will be superseded gradually as changes archive
  requirements into `openspec/specs/`.
