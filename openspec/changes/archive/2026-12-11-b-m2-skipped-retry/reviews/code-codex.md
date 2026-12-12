---
reviewer: codex (OpenAI GPT family)
role: code
homogeneous: false
base: 34956e9
date: 2026-12-11
---

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| R1 | blocking | `apps/desktop/src-tauri/src/services/backup.rs:953`, `apps/desktop/src-tauri/src/services/backup.rs:960`, `apps/desktop/src-tauri/src/services/backup.rs:1157` | Lowercasing does not implement Unicode caseless matching. Greek `Σ` and final sigma `ς` are case equivalents, but the lowercase keys for `Σ` and `ς` differ. This breaks the requirement to protect unreadable paths regardless of letter case. | The manifest contains `notes/Σ/a.md` and the scan reports `notes/ς` as unreadable. The planner includes `notes/Σ/a.md` in the trash list, and the run removes its manifest entry. | fixed (fold_case = upper then lower; sigma case in plan_protected_ignores_case_when_matching_protected_paths) |
| R2 | major | `apps/desktop/src-tauri/src/commands/backup.rs:435`, `apps/desktop/src-tauri/src/commands/backup.rs:443`, `apps/desktop/src-tauri/src/commands/backup.rs:517`, `apps/desktop/src-tauri/src/services/backup.rs:364`, `apps/desktop/src-tauri/src/services/backup.rs:1478` | `run_one` discards errors from saving the outcome and reports success. The new retry condition depends on that save. | A backup skips one item, but a transient config write failure leaves `lastSkipped` at zero. The completion event reports success. With no later edit or prior error, the scheduler leaves the target idle, and reopening Settings still shows no skipped count. | fixed (a failed save sets result.error "Backup finished, but its status could not be saved"; inspection only, no config-write fault seam) |
| R3 | major | `apps/desktop/src-tauri/src/commands/backup.rs:375`, `apps/desktop/src-tauri/src/commands/backup.rs:385`, `apps/desktop/src-tauri/src/commands/backup.rs:435`, `apps/desktop/src-tauri/src/services/backup.rs:1489` | The per-target run guard ends when the backup worker returns. Outcome persistence runs in a separate worker and can overwrite a newer run’s count. | An automatic run skips an item and releases the guard. Before its outcome is saved, a manual run succeeds with zero skips and saves its result. If the older save finishes last, Settings shows the stale warning and the scheduler keeps retrying a complete backup. | fixed (outcome stored inside the guarded worker, before the guard drops; inspection only) |

## Not checked

I reviewed the supplied diff and OpenSpec packet without editing files. The reported `cargo test backup` result was 37 passed and the reported settings Vitest result was 88 passed. I did not rerun those tests, run `pnpm check`, or exercise the backup flow on Windows or macOS. Unrelated working-tree changes were outside scope. Separate security and performance reviews were outside this code-review assignment. The cross-review skill calls for both because the diff touches `commands/` IPC and backup scanning.