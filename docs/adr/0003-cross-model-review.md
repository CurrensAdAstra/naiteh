# 0003. Role-based agent assignment and cross-model code review

- Status: Accepted
- Date: 2026-11-26
- Deciders: project owner; Claude Code (Lead Architect)
- Related: `.agents/skills/naiteh-cross-review/SKILL.md`, `.claude/agents/`

## Context

The project already benefits from independent verification: the F1–F5 fix
prompts were checked by three agents before implementation, which found an
invalid premise (F3) and a weak policy (F4) (`docs/fix-plan-F1-F5.md`). A
reviewer from the same model and context as the implementer tends to share its
blind spots. Several agents may be available (Claude Code today; Codex and
Gemini CLIs are optional), and their availability changes over time.

## Decision

- Roles (Lead Architect, Requirements Analyst, Software Developer, Test
  Engineer, Code Reviewer, Security Reviewer, Performance Engineer) are
  assigned **per change by task characteristics**, never hard-wired to a
  model. The assignment is recorded at the top of the change's `tasks.md`.
- The Code Reviewer comes from a **different model family** than that change's
  Developer. Security and Performance reviewers are triggered by what the diff
  touches (see the skill).
- Reviewers are read-only and write findings to
  `openspec/changes/<name>/reviews/<role>-<agent>.md` using the skill's table.
- If no second family is available, a fresh-context reviewer of the same family
  is used and the review is marked `homogeneous: true`; this is reported to the
  user and does not count as cross-model.
- No archive while a `blocking` finding is open.

## Alternatives considered

- **Fixed model per role** — brittle when tools change; rejected by the owner.
- **Single self-review** — misses shared blind spots.

## Consequences

- Installing Codex CLI or Gemini CLI (user-level, not a project dependency)
  enables true cross-model review; until then reviews are homogeneous.
- Review files become part of the change's history in `openspec/changes/archive/`.
