---
reviewer: code-reviewer subagent (Claude Opus 5.5, Anthropic / Claude family)
role: code
homogeneous: true
base: 082c9cc (uncommitted working tree, scoped to the 5 change paths)
date: 2026-11-26
---

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| R1 | minor | apps/desktop/src-tauri/src/services/backup.rs:1443-1448, apps/desktop/src-tauri/src/commands/backup.rs:436-441 | The proposal says "skipped files are retried on every run anyway", but auto-backup only fires again when the vault changed (`changed_since_last_run`) or the last run failed (`last_error`). A run with `skipped > 0` has `error: None`, so it sets `last_backup_at` and clears `last_error`. Also, `skipped` is not persisted on the target. Only the in-memory `lastResults` / `backup:done` carry it. | A new note `notes/c.md` is saved. Antivirus or Drive holds it open when the auto run scans, so it is skipped and the run counts as a success. The user makes no more edits, so no auto run retries until the next edit, and `notes/c.md` stays without a backup with no lasting warning (after a restart the count is gone). The trash guarantee still holds. The gap is in the claim that a later run retries the file. Either fix the wording in proposal/wiki, or have `skipped > 0` keep the target due (for example by treating it like `last_error` in `is_due`). | fixed (wording in proposal; scheduler retry deferred to user) |
| R2 | minor | vault/wiki/ipc-api.md:698, vault/wiki/vault-and-data.md:57-68 | Wiki facts are not updated yet. `BackupRunResult` in ipc-api.md still lacks `skipped`, and vault-and-data.md → Backup does not say that unreadable files keep their backup and are reported. The working-tree diff of `ipc-api.md` only has unrelated sync edits. Tasks 5.1/5.2 are still open. | Someone who reads the wiki (the source of truth per CLAUDE.md) sees a DTO shape that differs from the code. This blocks archive under the "wiki updated for every changed fact" rule. Raised so it is not missed. | fixed (ipc-api.md, vault-and-data.md) |
| R3 | minor | apps/desktop/src-tauri/src/services/backup.rs:1110-1115 | The spec scenario "Upload-time read failure is counted" (`Err(_) => out.skipped += 1`, with the previous manifest entry kept and `error` null) has no test. The new unix tests only cover failures at scan time, because a file that is unreadable at scan never reaches `p.upload`. | A later refactor could turn the upload-time read error back into a silent skip, or into `?` (which aborts the run), and no test would catch it. One approach: a unit test that edits a file after the first run, then fails the read between scan and upload. This is hard with the current API. A test seam could help: pass a read closure, or split the upload loop. Otherwise, record in tasks.md that this scenario is verified by inspection only. | fixed (test run_counts_upload_time_read_failures_and_keeps_old_backup) |
| R4 | minor | apps/desktop/src-tauri/src/services/backup.rs:782-789, 1815-1835 | `skipped` counts an unlistable folder as **1**, however many files it holds. The spec says the run reports "how many vault files it could not back up". The folder test only asserts `skipped >= 1`, which hides the difference. The design (§1) does say folders count once, so code and spec disagree only on wording. | A folder `notes/p` with 40 notes cannot be listed, and the UI shows "1 skipped (unreadable)". The user underestimates how incomplete the mirror is. One fix: change the spec/UI wording to "items" or "files or folders". Another: count the manifest keys under the protected prefix. | fixed (spec wording: items, folder counted once) |
| R5 | nit | apps/desktop/src-tauri/src/services/backup.rs:804-808, 814 | A non-UTF-8 name is counted as skipped before `keep(rel)` is evaluated, so a junk/temp name that would be excluded anyway (watcher-ignored patterns) still adds to the count. | A stray non-UTF-8 temp file in a vault folder shows "1 skipped (unreadable)" on every run, even though it would never be backed up. This is cosmetic, but it is a persistent false alarm. | fixed (test non_utf8_names_count_as_skipped_unless_excluded) |
| R6 | nit | apps/desktop/src-tauri/src/services/backup.rs:892-895 | `plan` is now `#[cfg(test)]`. Design §2 says "`plan` delegates to it". It still does, but only in tests. That is fine (no non-test caller remains; checked with grep), but it differs slightly from the design text. | None at runtime. Note it in design.md so the next reader isn't surprised. | fixed (design §2) |

Checked and found correct (no finding):

- Root `read_dir` failure is still `Err(Io)` (`services/backup.rs:785`).
- A subdir `NotFound` is still ignored. A subdir with any other error is protected as a folder prefix.
- A failed `symlink_metadata` with `NotFound` is a deletion, and any other error protects the entry.
- A failed scan read with `NotFound` is a deletion, and any other error protects the file.
- `is_protected` matches the exact key, `p + "/"` descendants, and `""` (root, so nothing is trashed). Its test covers the sibling-prefix case `notes/pq.md`.
- In the upload loop, `NotFound` is still a silent skip, and other errors are counted. The manifest entry is untouched on a skip.
- Real deletions are still trashed (`run_reports_no_skipped_files_on_a_clean_run`, plus the existing incremental test, which is unchanged).
- `LocalDirFs::list_files` (`:1015`) and `backup_compare` (`commands/backup.rs:540`) go through the unchanged wrappers. Their behaviour is unchanged, except that `walk_files` now skips iterator `Err` entries explicitly, as `.flatten()` did before.
- DTO: Rust `skipped: usize` is serialized camelCase as `skipped`, matching TS `skipped: number`. `BackupRunResult` is `Serialize` only and never deserialized from persisted state, so the new field cannot break old data. All three Rust constructors set it.
- UI: when `skipped = 0`, the per-target and aggregate text is identical to before. The JSX `{" "}`-free join renders `unchanged, 1 skipped (unreadable).` as intended.
- Existing test fixtures only gained `skipped: 0`. No assertion was removed or loosened.
- The unix tests restore permissions before `unwrap()`, and they return early when running as root.
- No secrets. No writes to the vault (the scan is read-only, so `services/fs.rs` does not apply). `architecture.md` is not touched.

## Not checked

- I did not run cargo or pnpm. I rely on the reported `pnpm check` pass (frontend 846, Rust 536 + 1 ignored).
- Windows behaviour (whether sharing violations map to `PermissionDenied`/`Other` and never `NotFound`) was not verified at runtime. The unix-only tests do not cover it.
- SFTP target (`backup_sftp.rs`): I only checked that it goes through the same `run_backup`. I did not re-review its remote error paths.
- Performance of the scan: left to the performance review (task 4.2). On inspection, `is_protected` is O(|protected|) per trash candidate, and the change adds no file reads.
- Other uncommitted files in the tree (sync, notes tree), which are unrelated work.
