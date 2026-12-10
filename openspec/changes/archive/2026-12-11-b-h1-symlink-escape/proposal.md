# Proposal: b-h1-symlink-escape

## Why

Two inherited symlink escapes are still open:

- **B-H1** (code review 2026-10-13, assessment item 5): `LocalDirFs::abs`
  (the Drive-folder backup target) joins the relative path lexically and
  only rejects `..`. A symlink inside the target folder — for example one
  synced from another machine — lets `backup_read_file` read, and a backup
  run write, rename or delete, outside the target folder.
- **S1** (home-dashboard security review; Codex home-dashboard review R1):
  `collect_md_files` follows a symlink at the root it is given. If
  `<vault>/notes` or `<vault>/journal` is itself a symlink to a folder
  outside the vault, the index — and through it tags, search snippets,
  timeline and the Home task list — shows files from outside the vault.
  Writes are already safe (`resolve_in_vault`).

## Current behaviour (confirmed)

- `services/backup.rs` `LocalDirFs::abs`: `safe_rel` + `PathBuf::push`.
  Used by `read`, `write_atomic`, `rename`, `remove`. `list_files` walks
  without following symlinks.
- `services/notes.rs` `collect_md_files(dir)`: `dir.is_dir()` and
  `read_dir(dir)` follow a symlinked `dir`; entries below are not followed.
  Callers that pass a vault folder without a containment check:
  `services/index.rs` `collect_taggable_files` (`notes/`, `journal/`),
  `commands/notes.rs` `notes_list_walk` (no folder given → `notes/`),
  `services/chat_doc.rs` (`notes/`).

## What changes

- `LocalDirFs::abs` resolves the deepest existing ancestor of the joined path
  (`canonicalize_lenient`) and refuses (`InvalidPath`) a path whose resolved
  form is not under the resolved target root. The target root itself may be
  a symlink (a user may pick one).
- New `notes::collect_vault_md_files(vault_root, dir)`: lists `dir` only when
  its resolved form is inside the resolved vault root; otherwise it returns
  nothing. The three callers above use it.

Codex review additions: the same check for `quick_list` (`notes/_inbox`),
`notes_list_dirs` (`notes/`) and `journal_month_meta` (linked day files are
skipped); the backup folder check also covers the parent of the entry; and a
dangling link is never treated as a missing path (`canonicalize_lenient`).

## Out of scope

- SFTP targets (paths are resolved by the server; no symlink API used).
- TOCTOU between the check and the file operation.

## Impact

Rust `services/backup.rs`, `services/notes.rs`, `services/index.rs`,
`commands/notes.rs`, `services/chat_doc.rs`. Wiki `vault-and-data.md`
(Backup; vault layout), `concurrency-safety.md` or security notes if they
describe symlinks.
