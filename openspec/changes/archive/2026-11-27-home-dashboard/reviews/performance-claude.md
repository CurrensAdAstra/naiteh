---
reviewer: Claude Code (Claude Opus 5.5, Anthropic) — performance-engineer subagent, fresh context
role: performance
homogeneous: true
base: 86538f9 (working tree, uncommitted)
date: 2026-11-27
---

Scope: `commands/tasks.rs`, `services/tasks.rs`, the shared `ContentCache` /
`TagIndex` (`services/index.rs`), `features/home/useHomeDashboard.ts`,
`TasksCard.tsx`, `AgendaCard.tsx`, `taskGroups.ts`, and the `HomePage.tsx`
wiring. Reference scenario: **10k Markdown files / 100 MB** vault. Home is the
start view and the scratchpad is open in the editor there, so the user types
on Home. Autosave fires 800 ms after typing stops (`AUTOSAVE_DELAY_MS`,
`state/autosave.ts:44`). Typing in bursts means about one save per 1–2 s.

Measured baseline (Linux, ext4, warm page cache, Python as a rough stand-in
for Rust std I/O; 10k files × 9.6 KB):
`stat` × 10k = **53 ms**; `read_to_string` × 10k (96 MB) = **325 ms**;
read + lowercase = **378 ms**. Windows NTFS with Defender is usually 5–20×
slower to open many files. Expect **seconds** per full pass there.

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| P1 | major | apps/desktop/src/features/home/useHomeDashboard.ts:39-46 | `tasks_list` runs after **every** successful autosave (`onSaved`), with no debounce, no coalescing and no check that the saved text changed a task. The write before it invalidated the index (`index.rs:286-292`), so each call does a full `build()`: O(N) opens, reads and front-matter parses. Then `collect_tasks` does O(N) `stat` calls through `ContentCache::get` (`index.rs:88`) and an O(total task lines) parse. The frontend ticket only throws away stale *results*; every backend call still runs to the end. Home already makes 2 `notes_list` calls per save (`HomePage.tsx:100,115`). This change adds a 3rd full-index consumer, so cost per save goes up by about +50% and +10k `stat`. | 10k/100 MB vault, user types in the scratchpad and pauses every ~1 s. Each save: 3 index builds (no single-flight, see P2) ≈ 3 × ~0.35–0.5 s CPU+I/O on Linux, plus 10k `stat` (~50 ms), plus serializing up to 5000 items. That is ~300 MB read per save, ~1.2–1.5 s of blocking-pool work per second of typing. On Windows each build takes seconds, which is longer than the save interval. Calls then pile up on the blocking pool and the `contents` mutex, and the panel lags further and further behind. Typing prose that touches no task line still pays the whole cost. | fixed — re-list only when a save changes that file's task lines; 300 ms coalescing, one request in flight; test P1 |
| P2 | major | apps/desktop/src-tauri/src/services/index.rs:247-280 | `get_or_build` has no in-flight de-duplication. Every caller that finds `snapshot == None` runs its own `build()` outside the lock. If a write lands mid-build (generation changed), each caller rebuilds up to `MAX_BUILD_ATTEMPTS = 3` times. The behaviour was already there; this change makes it worse by adding a third concurrent caller per save, and its caller fires at the same moment as the other two (same `onSaved` tick). | Same scenario. Save k+1 lands while the 3 builds for save k are running (likely on Windows, where a build takes more than 1 s). Each of the 3 callers can retry ×3, so up to **9 full vault reads (~900 MB) per save**. Worst-case work is O(callers × attempts × N). | deferred — pre-existing; next change p1-incremental-tag-index |
| P3 | major | apps/desktop/src-tauri/src/commands/tasks.rs:30-37; services/index.rs:65-69,103-112 | Memory: `tasks_list` fills the shared, **unbounded** `ContentCache` with every indexed file. Each entry keeps both `text` and `lower` (`to_lowercase()` of the whole file), so the cache holds about 2× the vault for the whole session. Before this change only `search_text` filled it, and only after the user searched. Home is the start view, so the full cache now loads in **every** session. Tasks never read `lower`, so half of that memory and the lowercase CPU are wasted for this caller. The cache scales with vault size; it should scale with what the panel needs (about 5000 tasks × ~200 B ≈ 1 MB). | 100 MB vault → ~200 MB extra resident memory (plus `String` slack) from the first Home render, even if the user never searches. 1 GB vault (e.g. large imported clippings) → ~2 GB. First fill costs read + lowercase ≈ 0.4 s on Linux, several seconds on Windows. | fixed — TaskCache (path+mtime+size → parsed tasks), no file text kept; test task_cache_rereads_only_changed_files |
| P4 | minor | apps/desktop/src-tauri/src/services/index.rs:296-304; commands/tasks.rs:30 | `with_contents` holds the single `contents` `std::Mutex` for the whole scan, cold-file disk reads included. `tasks_list` and `search_text` therefore run one after another. A cold first `tasks_list` (100 MB read) blocks any search issued at the same time. Repeated `tasks_list` calls from P1 queue up on this mutex and hold blocking-pool threads while they wait. No network I/O happens under the lock, so this is latency, not a deadlock. | User opens the app (Home runs a cold `tasks_list`) and presses the search shortcut right away. The search waits for the full 100 MB fill: ~0.4 s on Linux, multiple seconds on Windows. During fast typing on Home, each queued `tasks_list` holds a blocking thread. | fixed — TaskCache has its own lock; tasks never block search |
| P5 | minor | apps/desktop/src/features/home/useHomeDashboard.ts:39-46 | The effect depends on `contentVersion`, so each content-change notification re-subscribes and fires an immediate `tasks_list`. That includes the `notifyVaultContentChanged()` in `createCapture` (`HomePage.tsx:157`) and watcher bursts. Watcher bursts (git pull or Drive sync touching many files) each bump the version, so each one starts a full pass. Nothing coalesces them. | A sync pull changes 200 files and sends several `contentVersion` bumps within a second. Result: several `tasks_list` + 2× `notes_list` each, all on an invalidated index (as P1/P2). | fixed — contentVersion changes go through the same coalesced refresh |
| P6 | minor | apps/desktop/src-tauri/src/commands/tasks.rs:66-73 | Each `TaskItem` carries a cloned `rel_path` and `title`. At the 5000 cap the IPC payload is about 0.75–1.8 MB of JSON (text ≤ 300 chars). It is serialized, sent and `JSON.parse`d on every refresh, so P1 multiplies the cost. The cost per call is fine; the frequency is what makes it matter. | Notes with 5000 tasks and typing on Home: ~1 MB JSON + ~5–15 ms parse on the main thread per save, followed by a full regroup/sort (P7). | accepted — ≤5000 items; payload only sent on mount or real task changes now |
| P7 | minor | apps/desktop/src/features/home/TasksCard.tsx:41-49,150-176 | Every refresh creates new item objects, so `groupTasks` re-sorts all items (O(n log n), n ≤ 5000; ~2–5 ms). Up to 5 groups × 50 = 250 rows re-render without a memoized row component, and each row with a date calls `dueLabel` → `toLocaleDateString` (Intl). Then `useEffect(() => setOverrides(new Map()), [tasks])` forces a **second** render of the card after every refresh. `buildAgenda` filters the full list 7 times (`taskGroups.ts:61`, 35k comparisons, negligible). Each refresh is cheap on its own (estimated < 10 ms per refresh on a mid-range laptop) and `GROUP_LIMIT` keeps the DOM bounded. Combined with P1 it adds main-thread work during typing, while the scratchpad editor shares the same thread. | 5000 open tasks, typing on Home: 2 renders × 250 rows + sort per save, on the same thread as CodeMirror input. Jank is unlikely by itself but adds up with P6. | fixed — override state removed (live merge); groups memoised on items |
| P8 | nit | apps/desktop/src/features/home/HomePage.tsx:228 | `dashboard.tasks?.items ?? []` creates a new array on each render while tasks are `null`, which invalidates `AgendaCard`'s `useMemo`. It only happens before the first load, so the cost is negligible. | — | fixed — shared empty array |

### What is fine

- `tasks_list` runs on `fsx::run_blocking` (`commands/tasks.rs:27`), not the
  Tauri main thread. No vault lock or sync gate is taken, and no network I/O
  happens under any lock.
- `ContentCache` keys on (rel_path, mtime, size). A warm refresh re-reads
  only changed files (the scratchpad). The cost that remains is the O(N)
  `stat` sweep plus the index rebuild.
- The `retain` calls in `search_text` and `tasks_list` use the same
  predicate (the snapshot's files), so the two commands do not evict each
  other's entries. They share fills: a search after Home is warm, and Home
  after a search is warm. Early return on truncation (`tasks.rs:60-65`)
  still runs `retain` afterwards, which is correct.
- The parser is a single pass, O(file length). The `contains('[')`
  pre-filter (`tasks.rs:56`) skips files without tasks cheaply. Item count
  and text length are capped (5000 / 300 chars).
- The calendar reloads only on date change (`useHomeDashboard.ts:48-63`), so
  typing causes no network calls.
- `TasksCard`'s `scratchpadReady` selector returns a boolean, so editor
  keystrokes do not re-render the card.

## Recommended mitigations (in priority order)

1. **Skip refreshes when no task changed (fixes P1 for the common case).**
   `onSaved` already passes `(source, content)` (`state/autosave.ts:65`). In
   `useHomeDashboard`, build a signature from the saved `content` with a
   frontend parse that matches the Rust one (same marker regex as
   `lib/markdownTasks.ts`, fence-aware): the list of `(line, done, text)`.
   Compare it with the signature of the items currently listed for that
   `relPath`. Call `tasks_list` only when they differ. Typing prose (most
   scratchpad typing) then costs O(doc) in JS and **zero** IPC. The
   signature includes line numbers, so inserting lines above a task still
   triggers a refresh, which keeps toggles from returning `"moved"`.
   Optional: patch that document's items locally and skip the IPC call
   entirely.
2. **Trailing debounce and single in-flight request for `refreshTasks`
   (fixes P1 rest, P5).** Use a trailing debounce of about 1.5–3 s for
   `onSaved`- and `contentVersion`-triggered refreshes, and allow at most
   one request in flight: if one is running, set a `dirty` flag and run
   once more when it finishes. Explicit refreshes (after a toggle, the
   Refresh button) bypass the debounce. Do the same for `HomePage.refresh`
   (the existing P1 in `docs/architecture/assessment-2026-11-26.md`, row 2),
   since its 2 `notes_list` calls fire on the same tick.
3. **Single-flight `get_or_build` (fixes P2).** When a build is in progress
   for a slot, make later callers wait on it (e.g. a `Condvar` or a shared
   `Arc<OnceLock>` per generation) instead of starting their own scan. A
   burst of k concurrent readers then costs 1 build per generation instead
   of k × up to 3. This belongs to the `p1-incremental-tag-index` follow-up,
   but it is cheap and worth doing now, because this change adds a
   concurrent caller.
4. **Do not keep the whole vault's text for tasks (fixes P3, most of P4).**
   Add a small per-file **task** cache keyed by `(rel_path, mtime, size)`
   holding `Vec<ParsedTask>` (memory ∝ task count, ~1 MB at the cap).
   `tasks_list` should not fill `ContentCache` at all. This goes against
   the design's "No new cache" line (design.md §1), but that cache is
   derived from Markdown and memory-only, so the ADR 0005 reasons still
   hold. At a minimum, compute `CachedText::lower` lazily (`OnceLock`) so
   non-search callers do not pay for or keep it, and record that the cache
   is now filled at startup in `vault/wiki/ipc-api.md` ("Tasks") and ADR
   0005. Consider a byte budget for `ContentCache` (LRU) as a follow-up.
5. **Optional: skip the `stat` sweep.** The freshly rebuilt snapshot
   already has each file's `mtime`/`size` (`NoteMeta`,
   `domain/note.rs:12-13`). The task cache could validate against those
   instead of calling `metadata()` again, which removes 10k syscalls per
   call. Check that the mtime resolution (ms `i64`) is good enough before
   relying on it.
6. **P7/P8 (low priority).** Replace the overrides-reset effect with
   overrides keyed to the `tasks` identity (store `{ forTasks, map }` and
   ignore it when `forTasks !== tasks`), which removes the second render.
   Use a memoized `TaskRow` and a module-level `const EMPTY: TaskItem[] = []`
   for the `?? []`.

Expected result with 1 + 2: typing on Home with no task edits does no
`tasks_list` work. Task edits cost at most one pass per debounce window and
never overlap. With 3 as well, concurrent Home reads cost one index build
per write instead of 3–9. With 4, memory drops from ~2× vault to ~1 MB for
users who never search.

## Not checked

- No Rust benchmark was run. The numbers above are a Python I/O stand-in
  plus estimates; they are not profiled `tasks_list` / `build()` timings.
  Windows/macOS figures are extrapolated, not measured.
- Correctness of the parser, `taskActions` write paths (StaleWrite, live
  editor dispatch), and security of the new command: Code and Security
  Reviewers' scope.
- Unrelated WIP in the same working tree (`commands/sync.rs`,
  `services/git.rs`, `features/notes/*`, `features/sync/*`) was not
  reviewed.
- Watcher event frequency during sync (P5) was inferred from
  `contentVersion` usage, not traced through `vaultContentStore` and the
  watcher's debounce.
- `pnpm check` result was not provided in the packet and was not run here.
