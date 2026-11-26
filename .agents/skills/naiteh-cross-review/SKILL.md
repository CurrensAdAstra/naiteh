---
name: naiteh-cross-review
description: Heterogeneous (cross-model) code review for a naiteh change - how to build the review packet, pick reviewers, write findings and close them. Use at workflow step 9, or whenever the user asks for a code, security or performance review of a change.
license: MIT
metadata:
  author: naiteh
  version: "1.0"
---

# Cross-model code review

Goal: a reviewer that did not write the code and does not share the
implementer's model family reads the change cold. See
`docs/adr/0003-cross-model-review.md`.

## 1. Pick reviewers

- **Code Reviewer:** always. Use an agent from a different model family than the
  change's Developer (e.g. Codex or Gemini reviews Claude-written code, and the
  other way round).
- **Security Reviewer:** required when the diff touches `commands/` IPC, path
  handling (`resolve_in_vault`, `vault_path`), credentials/keychain, network
  (`llm.rs`, `calendar.rs`, `backup_sftp.rs`, git remotes), hooks, Markdown /
  Mermaid rendering, CSP or capabilities.
- **Performance Engineer:** required when the diff touches `index.rs`, search,
  autosave, watcher, sync, backup scanning, or anything that is O(vault size).
- **Fallback:** if no other model family is installed, use a fresh-context
  reviewer of the same family and write `homogeneous: true` in the review file
  header. Report this to the user; it does not count as cross-model.

## 2. Review packet (give the reviewer exactly this)

1. `openspec/changes/<name>/proposal.md`, `design.md`, `specs/`, `tasks.md`
2. The diff: `git diff <base>...HEAD -- <paths>` (or the working-tree diff)
3. Test evidence: the `pnpm check` result
4. This skill and the role file (`.claude/agents/<role>.md`)

Do **not** include the implementer's own judgement of the code ("this is
correct because…"); the reviewer must reach their own conclusion.

Example invocations (read-only):

```bash
codex exec --sandbox read-only "Follow .agents/skills/naiteh-cross-review/SKILL.md as Code Reviewer for openspec/changes/<name>. Diff base: main."
gemini -p "Follow .agents/skills/naiteh-cross-review/SKILL.md as Security Reviewer for openspec/changes/<name>. Diff base: main."
```

In Claude Code, use the subagents `code-reviewer`, `security-reviewer`,
`performance-engineer` (`.claude/agents/`).

## 3. Reviewer rules

- Read-only: do not edit code, tests or config. Write only the review file.
- Verify each finding against the code before reporting it; drop what you
  cannot support with `path:line`.
- Check CLAUDE.md rules too (wiki updated? `[architecture]` commit split? no
  secrets? no test removed?).

## 4. Review file

Path: `openspec/changes/<name>/reviews/<role>-<agent>.md`

```markdown
---
reviewer: <agent + model family>
role: code | security | performance
homogeneous: false
base: <commit>
date: YYYY-MM-DD
---

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| R1 | blocking / major / minor / nit | path:123 | ... | concrete input → wrong result | open |

## Not checked
<what was out of scope or could not be verified>
```

Severity: **blocking** = data loss, security hole, broken requirement or CI
failure; **major** = bug in a realistic path; **minor** = edge case or
maintainability; **nit** = style.

## 5. Closing findings (step 10)

The Developer fixes each blocking/major finding with a regression test first
(`naiteh-tdd`) and sets Status to `fixed (<commit or test name>)`. A finding is
`waived` only when the user says so. Re-review the fixes with the same
reviewer when practical. The change is archivable only when no `blocking`
finding is `open`.
