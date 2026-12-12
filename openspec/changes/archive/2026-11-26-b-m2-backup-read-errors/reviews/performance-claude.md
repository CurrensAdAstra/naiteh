---
reviewer: performance-engineer subagent (Claude, Opus 5.5)
role: performance
homogeneous: true
base: 082c9cc (uncommitted working tree)
date: 2026-11-26
---

Scope: `services/backup.rs`, `commands/backup.rs`, `lib/api/backup.ts`,
`features/settings/sections/BackupSection.tsx` (working-tree diff only).

Summary of costs checked:

- Scan stays O(entries walked) for `read_dir` / `symlink_metadata`, plus
  O(vault bytes) for the full read of each file. That is the same as at
  `082c9cc`. No extra read, stat or `read_dir` was added. The error branches
  only do a `BTreeSet::insert` (O(log P)) and a counter increment.
- The upload loop still reads each planned file once more
  (`services/backup.rs:1099`). That second read is pre-existing and not new.
- Threading: `run_backup` runs inside `fsx::run_blocking`
  (`commands/backup.rs:384`). `backup_compare` keeps `scan_local`
  (`commands/backup.rs:540`). No new locks. The `try_begin` guard is unchanged.
  No vault lock or sync gate is held across network I/O.
- `LocalDirFs::list_files` (`services/backup.rs:1015`) now builds and drops a
  `WalkGaps`. It allocates only on error paths, so the cost is negligible.
- Memory: `LocalScan.protected` holds O(P) rel-path strings (P = unreadable
  paths), and only for one run. An unlistable folder adds 1 entry, not one per
  file under it. Memory is bounded by what is needed.
- Frontend: a string append and one extra field in a reduce over targets.
  There is no refetch and no list rendering.

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| P1 | minor | apps/desktop/src-tauri/src/services/backup.rs:898-905, :924 | `is_protected` scans the whole `protected` set for every trash candidate. A trash candidate is a manifest key absent from the local listing (the `&&` short-circuits correctly, so present keys are never checked). The cost is O(T × P) prefix compares, where T = manifest keys missing locally and P = protected paths. In the common case it is trivial: one locked file or one unlistable folder gives P ≈ 1, so T × 1. It degrades quadratically only when many individual files are unreadable at once, and those files are then also the trash candidates (T ≈ P). | A 50k-file vault on a cloud-synced folder (Files-On-Demand placeholders offline, or AV sweeping) where most reads fail with non-NotFound: T ≈ P ≈ 50k → 2.5e9 `strip_prefix` compares. That is roughly 10-25 s of CPU on the blocking pool per run, repeated every auto-backup. At 10k files it is 1e8 compares, about 0.5-1 s. It is correct, just slow. Fix: check `rel` and each ancestor prefix with `protected.contains` (walk `rel.rmatch_indices('/')`, plus `""`). That is O(depth × log P) per key, so O(T × depth × log P) overall. The existing `plan_protected_keeps_unreadable_paths` test (including the `notes/pq.md` prefix case) already covers the semantics. | fixed (ancestor lookups in is_protected) |
| P2 | nit | apps/desktop/src-tauri/src/services/backup.rs:898-905 | When the set contains `""` (an iterator error at the vault root), every key is protected. The `p.is_empty()` check is evaluated per element inside `any`. `""` sorts first in a `BTreeSet`, so it short-circuits on the first element, and the cost is O(T). This is fine as written. It is noted only so that a rewrite for P1 keeps the `""` fast path (for example, `if protected.contains("") { return true }`). | n/a (no current cost issue) | fixed (`""` checked first in is_protected) |

No blocking or major performance findings.

## Not checked

- Measured timings. No cargo or pnpm runs were allowed (read-only review).
  The P1 numbers are estimated at about 5-10 ns per short-string
  `strip_prefix` compare.
- The pre-existing costs, which this change does not alter: every run reads
  every non-excluded vault file in full, O(vault bytes), plus a second read
  of uploaded files. Files that are skipped are retried, so they are re-read
  on every run. This is by design (proposal, "Open questions").
- SFTP (`backup_sftp.rs`) behaviour and remote-side `list_files` cost, which
  are not in the diff.
- Other uncommitted files in the working tree (NotesListPanel, buildTree,
  sync, git), which are unrelated to this change.
