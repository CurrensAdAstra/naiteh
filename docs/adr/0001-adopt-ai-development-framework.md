# 0001. Adopt the AI development framework

- Status: Accepted
- Date: 2026-11-26
- Deciders: project owner; Claude Code (Lead Architect)
- Related: [assessment-2026-11-26](../architecture/assessment-2026-11-26.md), [0002](0002-wiki-facts-openspec-changes.md), [0003](0003-cross-model-review.md)

## Context

naiteh is a brownfield app with a working, informal AI-assisted cycle:
a full review assigns IDs (`docs/code-review-2026-10-13.md`), self-contained
fix prompts are written (`docs/fix-prompts-F1-F5.md`), the prompts are
verified and planned (`docs/fix-plan-F1-F5.md`, which invalidated F3 and
tightened F4/F5b), and commits cite the IDs (`31b2fee`, `aa57e1e`, …). CI
already enforces architecture rules with grep guards. OpenSpec skills were
installed for Claude Code and Codex but not configured (`openspec/config.yaml`
held only `schema: spec-driven`).

The owner asked for a systematic multi-agent environment combining OpenSpec,
Superpowers-based TDD, ADRs, multi-agent cross review and CI, without changing
app behaviour or the stack.

## Decision

1. **OpenSpec** (`spec-driven` schema) is the planning format for every
   behaviour change: `openspec/changes/<name>/{proposal,specs,design,tasks}`.
   Project rules live in `openspec/config.yaml`.
2. **TDD** is mandatory for code changes, following
   `.agents/skills/naiteh-tdd/SKILL.md`. That skill adapts the Superpowers
   red-green-refactor and debugging discipline; the Superpowers plugin itself
   is not installed (its planning skills overlap OpenSpec).
3. **ADRs** in `docs/adr/` for decisions spanning changes.
4. **Cross-model review** at step 9 ([0003](0003-cross-model-review.md)).
5. **CI** keeps all existing jobs and adds a guard that every registered Tauri
   command is documented in `vault/wiki/ipc-api.md`.
6. The 12-step workflow in `.agents/skills/naiteh-dev-workflow/SKILL.md` ties
   these together. `CLAUDE.md` stays the canonical agent instruction file;
   `AGENTS.md` and `GEMINI.md` point to it and summarise must-follow rules.

## Alternatives considered

- **GitHub Spec Kit** — duplicates OpenSpec and would add a third source of
  truth (`specs/`); OpenSpec's delta model fits brownfield better.
- **BMAD Method** — persona/PRD machinery is heavy for a solo project whose
  product scope already lives in the wiki and `architecture.md` roadmap.
- **Full Superpowers plugin** — its brainstorming/writing-plans skills compete
  with OpenSpec artifacts and it is Claude-only; only its TDD/debugging
  discipline was adopted, as a shared skill.

## Consequences

- Existing rules take precedence: wiki as source of truth, `[architecture]`
  commit marker, `services/fs.rs` writes, pnpm only.
- `docs/fix-*` style ad-hoc plans are replaced by OpenSpec changes going
  forward; historical files stay as they are.
- Requires the `openspec` CLI on developer machines
  (`npm i -g @fission-ai/openspec`); without it, artifacts can be written by
  hand in the same layout.
- Cross-model review needs a second model family installed (Codex or Gemini
  CLI); until then reviews are marked homogeneous.
