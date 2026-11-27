---
reviewer: Claude Code (Claude Opus 5.5, Anthropic)
role: security
homogeneous: true
base: 86538f9 (working tree, uncommitted)
date: 2026-11-27
---

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| S1 | minor (inherited, not introduced) | apps/desktop/src-tauri/src/services/notes.rs:688-695, services/index.rs:340-344 | `collect_md_files` checks `dir.is_dir()` and calls `read_dir(dir)`, and both follow a symlink at the root. If `<vault>/notes` or `<vault>/journal` is itself a symlink, the index lists files outside the vault. Symlinks further down are skipped, because `DirEntry::file_type` does not follow them (notes.rs:701-705). `tasks_list` now shows up to 300 chars of each task line from those files, which is the same exposure `search_text` and the index snippets already have. Writes are safe: `notesRead`/`notesWrite` go through `resolve_in_vault`, which rejects a path whose canonical form escapes the vault (notes.rs:592-613). | A synced remote commits `notes` as a symlink to `~/` → Home lists `- [ ]` lines from any `*.md` under home. Toggling one fails with `InvalidPath`. | deferred — inherited symlink walk; fold into b-h1 symlink hardening |
| S2 | minor (inherited) | apps/desktop/src-tauri/src/services/index.rs:89-116 | `ContentCache::get` reads the whole file with `read_to_string` and also stores a `to_lowercase` copy. There is no per-file size cap. `tasks_list` adds one more full pass, and Home runs it after every autosave and every content-version bump (useHomeDashboard.ts:39-46). Output is capped (5000 items, 300 chars of text), but input is not. | A multi-GB `.md` in `notes/` → about 2x its size held in memory. Index build and `search_text` already have this problem; this change only adds another way to hit it. Repeat calls are served from the cache, so the cost is memory, not repeated I/O. | mitigated — tasks_list no longer fills ContentCache (TaskCache holds parsed tasks only); search-side cap deferred |
| S3 | nit | apps/desktop/src-tauri/src/commands/tasks.rs:66-73 | `title` (index title from front matter or heading) is copied into every item without a cap, while `text` is capped. The payload is still bounded by the 5000-item cap times (title + rel_path + 300 chars). | A 1 MB front-matter title on a note with 5000 tasks → about 5 GB of JSON. This is contrived and needs the user's own vault content. | accepted — response bounded by the 5000-item cap |

No blocking or major findings.

## Verified (no finding)

- **Session gate:** `tasks_list` calls `require_session(&active)?` first (commands/tasks.rs:25). It is registered in `generate_handler!` (lib.rs:289), and `"tasks"` was added to `command_source()` (lib.rs:427). `every_registered_command_is_gated` and the 28 task tests pass locally (`cargo test --lib -- every_registered_command_is_gated tasks`).
- **No renderer-supplied paths:** the command takes no arguments. The vault root comes from `config::current_vault_root()` and the files from the index snapshot (`notes/` + `journal/` only). No file writes on the backend: `listing_does_not_modify_files` checks content and mtime.
- **Parser safety:** `parse_tasks` is linear and line-based, and its slices land on char boundaries. `fence_marker` slices after ASCII spaces and ASCII fence chars. `due_date` uses `candidate.get(..10)`, which returns `None` instead of panicking on a non-boundary, and only slices `[10..]` after that succeeds. No regex, so no ReDoS. Output is capped at 5000 items × 300 chars.
- **Rendering of untrusted text:** task `text`, `title`, `relPath` and calendar `title`/`location` are rendered only as React text children or `title` attributes (TasksCard.tsx:163-171, AgendaCard.tsx:253-264). No `dangerouslySetInnerHTML`, no Markdown/HTML rendering, and no `href` built from note or event data. CSP, capabilities and `tauri.conf.json` are unchanged.
- **Writes only on explicit action:** writes come only from the checkbox `onChange` (TasksCard.tsx:161 → `toggleTask`) and from the quick-add form submit (`addTaskToScratchpad`). The listing and the refresh never write.
- **Data-loss / concurrency:** `taskOffset` re-checks the marker, the done state and the capped text at the listed line before any change, and returns "moved" with no write on mismatch (taskActions.ts:36-50). Off-editor writes pass the version just read to `notesWrite`/`journalSave`, and a `StaleWrite` becomes "stale" with nothing overwritten. `journalSave` is used only for canonical journal paths (`journalDateFromRelPath` requires the folders to match the date, journalPath.ts:18-24). Any other path uses `notes_write` → `resolve_in_vault`.
- **Cross-vault protection:** `AppShell` is keyed by `active.root` (App.tsx:99), so Home's task list and editor are dropped on a vault switch. `toggleTask` captures the root before `notesRead`, re-checks it afterwards (taskActions.ts:65-67), and passes it as `expected_vault_root`. The backend `check_expected_root` rejects a mismatch (commands/notes.rs:174).
- **Secrets / network:** the change touches no keychain, credentials, logging of content, or network code. `calendar_events` is an existing command and only date bounds are passed to it. The open item M5 (calendar SSRF) is neither touched nor made worse, and B-H1 (backup) is not touched.
- **Process spawning / hooks:** none.

## Not checked

- Unrelated work-in-progress files on the branch: commands/sync.rs, services/git.rs, NotesListPanel.*, buildTree*, SyncListPanel.tsx, lib/api/sync.ts, and the non-Tasks parts of vault/wiki/ipc-api.md.
- I did not run the full `pnpm check` or the frontend Vitest suite. Only the Rust gate test and the task tests were run.
- Performance of a refresh on every autosave in large vaults. That belongs to the Performance Engineer.
