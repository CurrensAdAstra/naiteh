# Tasks: b-h1-symlink-escape

```
Roles: Lead Architect=Claude Code (main session) · Developer=Claude Code (main session)
       Test Engineer=Claude Code (main session; tests written and seen failing first)
       Code Reviewer + Security Reviewer=Codex CLI (cross-model; paths and backup targets)
       Performance=n/a (two canonicalize calls per target file operation; one per listed folder)
```

## 1. Failing tests (red)

- [x] 1.1 unix `folder_target_refuses_paths_that_escape_through_a_symlink` (read, write, remove, rename; outside file untouched)
- [x] 1.2 unix `folder_target_may_itself_be_a_symlink_and_may_hold_inner_links` (passes before and after: guards against over-blocking)
- [x] 1.3 unix `symlinked_notes_folder_outside_the_vault_is_not_indexed` (covers tasks, tags, search, timeline — all read the index)
- [x] 1.4 unix `symlinked_notes_folder_inside_the_vault_is_indexed` (passes before and after)

## 2. Implementation

- [x] 2.1 `LocalDirFs::abs` containment (design §1)
- [x] 2.2 `notes::collect_vault_md_files`; used by index, `notes_list_walk`, chat_doc (design §2)

## 3. Verify and docs

- [x] 3.1 `pnpm check`
- [x] 3.2 Wiki: concurrency-safety.md (Path containment)
- [x] 3.3 Codex code + security review (reviews/code-security-codex.md): R1–R5 fixed, each with a unix test seen failing first; R6 (snapshot path read while the watcher has not yet invalidated) deferred as a check-then-use race
