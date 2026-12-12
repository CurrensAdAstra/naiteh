# naiteh — agent context

This project keeps its agent instructions in **[CLAUDE.md](CLAUDE.md)**. See that
file for the documentation surfaces (the LLM wiki at `vault/wiki/`, the
implementation reference in `architecture.md`) and build/run instructions.

## Must-follow rules (summary of CLAUDE.md)

Read CLAUDE.md in full before changing anything. If you skip it, these rules
still apply:

1. **Facts live in `vault/wiki/`.** When the wiki and other docs disagree on a
   fact, the wiki wins. `openspec/specs/` holds requirements/scenarios only.
2. **Workflow.** Every change follows
   `.agents/skills/naiteh-dev-workflow/SKILL.md` (OpenSpec change → failing
   tests → implement → cross-model review → docs). Skills shared by all agents
   live in `.agents/skills/`.
3. **Tests.** Write the failing test first; never delete, skip or weaken an
   existing test.
4. **Done = `pnpm check` passes** (typecheck, lint, vitest, rustfmt, clippy
   `-D warnings`, cargo test).
5. **Commits** that touch `architecture.md` carry `[architecture]` in the
   subject line; keep those edits in their own commit.
6. **No secrets in files.** API keys, tokens and passwords never go into the
   repo, config or docs.
7. **Cross review.** When asked to review, follow
   `.agents/skills/naiteh-cross-review/SKILL.md` and write findings to the
   change's `reviews/` folder; do not edit code while reviewing.
