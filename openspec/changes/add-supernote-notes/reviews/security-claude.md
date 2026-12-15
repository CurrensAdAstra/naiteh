---
reviewer: Claude security-reviewer (Anthropic, same family as the Developer)
role: security
homogeneous: true
base: 3c5f51c
date: 2026-12-16
---

Scope: the uncommitted `add-supernote-notes` change on top of `3c5f51c`
(`services/supernote/*`, `commands/supernote.rs`, `domain/supernote.rs`, the
Supernote hunks of `lib.rs`, `auth.rs`, `Cargo.toml`, the frontend viewer /
API / Settings block, wiki `ipc-api.md` "Supernote"). The unrelated sync /
notes-tree work in the tree was not reviewed.

Paths below are relative to `apps/desktop/`.

S1-S3 were reproduced by compiling the real `parser.rs` and `render.rs`
(included by `#[path]`, stub `AppError`) into a throwaway binary outside the
repository and feeding them generated files. Figures are from that run.

## Findings

| ID | Severity | File:line | Finding | Failure scenario | Status |
|---|---|---|---|---|---|
| S1 | blocking | `src-tauri/src/services/supernote/parser.rs:339-343` (stored per layer at `:344-348`, per page at `:256-260`); surfaced again at `render.rs:137-140` and `import.rs:144-148`, `:168-173` | An unknown `LAYERPROTOCOL` value is copied into `Protocol::Other(String)` for every layer of every page. The value is bounded only by the 1 MiB metadata-block cap, and nothing stops all `PAGE<n>` keys and all five layer keys from pointing at the same block, so the copy is made up to 5000 x 5 times. Memory is proportional to values read from the file, which NFR-SN-1 forbids ("allocate memory proportional to values read from the file", "cannot crash the app"). | A 1,075,141-byte file: one layer block `<LAYERPROTOCOL:AAAA...(1,000,000 bytes)><LAYERBITMAP:24>`, one page block naming it for `BGLAYER`, `MAINLAYER`, `LAYER1..3`, a footer with 5000 `<PAGE1:addr>` entries. `Notebook::parse` asks for 5000 x 5 x 1 MB = 25 GB. Measured: 170 KB file (100 KB value) -> 2.4 GB RSS in 2.9 s; the 1 MB variant under a 3 GiB address-space cap -> `memory allocation of 1000000 bytes failed`, SIGABRT (exit 134). An allocation failure aborts the whole process, not just the blocking task, so `supernote_open` or `supernote_import` of this file kills the app (or drives the machine into swap / the OOM killer) and takes unsaved editor state with it. If parsing survives, the same strings are cloned into every page's warnings, into `SupernoteImportReport.warnings` over IPC and into `index.md` front matter. | fixed (`an_unknown_layer_format_is_skipped_without_echoing_its_name`, `rejects_pages_that_share_a_block_or_a_number`, `rejects_a_file_whose_metadata_exceeds_the_budget`) |
| S2 | major | `src-tauri/src/services/supernote/parser.rs:232-250` (duplicate `PAGE<n>` keys and repeated addresses accepted), `src-tauri/src/services/supernote/import.rs:141-157` (one PNG per page, no total budget), `src-tauri/src/commands/supernote.rs:168-221` (no cancellation) | Output size is not bounded by input size. Page blocks may alias, so one bitmap is rendered and written up to `MAX_PAGES` = 5000 times; there is no cap on total bytes written, no free-space check and no way to stop a running import. | A 5.3 MB file with one noise-filled highres `MAINLAYER` and 5000 `PAGE` entries pointing at the same page block. Measured: one rendered page = 2,630,428-byte PNG, 43 ms. Import writes 5000 x 2.6 MB = 13 GB into `notes/supernote/<slug>/` (about 24 GB with `APPLY_EQUIPMENT:N5`), i.e. roughly 2500x amplification, over several minutes with only a progress line and no Cancel. The folder then goes to git sync and to the Drive / SFTP backup targets. A full disk during the import also makes concurrent autosaves fail. | fixed (`an_import_that_outgrows_its_budget_is_refused_and_removed`, duplicate pages refused); no cancel button — still open as a follow-up |
| S3 | major | `src-tauri/src/services/supernote/parser.rs:256-260`, `:333-338`, `Meta::parse` `:90-123`, `Meta::get` `:125-130` | Parse work is not bounded by input size either. Each of up to 5000 pages re-parses its page block and up to five layer blocks, each up to 1 MiB, each `<K:V>` pair costing two heap allocations; aliasing makes every one of those 30,000 parses hit the same bytes. No work budget, no cancellation, and the command gives no feedback while it runs. | A 2.0 MB file whose page block and layer block are each ~1 MB of `<a:b>` pairs. Measured: 50 pages parse in 6.36 s, so 5000 pages is about 10.5 minutes of one core at 100 % for a single `supernote_open`. The viewer renders nothing while `doc` and `error` are both null (`src/features/supernote/SupernoteViewer.tsx:145`), so the user sees no window, no spinner and no way to abort; picking the file again starts a second thread. With several such files in one `supernote_import` the times add up. | fixed (`rejects_a_file_whose_metadata_exceeds_the_budget`: 16 MiB metadata budget per file) |
| S4 | minor | `src/features/supernote/SupernoteViewer.tsx:60-65`, `:84-86`; `src-tauri/src/services/supernote/mod.rs:43`; `src/App.tsx:99` | The open document is released only by the viewer's own Close paths. The effect cleanup sets `mounted.current = false` and nothing else, so when `AppShell` unmounts (app lock -> `LoginScreen`, or a vault switch via `key={active.root}`) `supernote_close` is never called. No backend code clears `SupernoteSession` on `auth_lock` or vault change (no reference to it outside `commands/supernote.rs` and `lib.rs`). | Open a 400 MB `.note`, lock the app. The file's bytes (a file from outside the vault, up to 512 MiB) stay in the backend until another file is opened or the app exits; after unlock they are still served to any caller that knows the id, and ids are a sequential counter starting at 1 (`mod.rs:38`, `:57`). Related, not security: I found nothing that resets `supernoteViewerOpen` (`src/state/uiStore.ts:144`, `:173-174`) on lock, so the remounted shell would mount a fresh viewer and open the native file picker unprompted after unlock. I did not run the app to confirm the second part. | fixed (`auth_lock` clears the session; viewer releases on unmount — `session_serves_only_the_current_document`, "releases the document when it is unmounted") |
| S5 | minor | `src-tauri/src/commands/supernote.rs:83-98`, `:121-160` | The session gate is checked once at entry and there is no single-flight. (a) An import started before the app is locked keeps writing to the vault for its full duration (minutes with S2), and keeps writing to the vault root captured at `:154` after a vault switch. (b) `supernote_page` and `supernote_import(docId)` can be invoked concurrently without limit; each page call allocates a canvas (2.6-4.9 MB), a PNG and its base64 copy on a blocking-pool thread. | (a) Start a 5000-page import, press Lock: page PNGs continue to appear in the locked vault. (b) A compromised webview fires several hundred `supernote_page` calls, or several `supernote_import(docId)` calls, against one open document: hundreds of blocking threads each holding ~10-20 MB, or N parallel copies of the S2 import. A webview that already has a session can do comparable damage through `notes_write`, and the Evernote import has the same shape for (a), hence minor. | open (minor; same behaviour as the Evernote import. Frontend now refuses a second import while one runs) |
| S6 | nit | `src-tauri/src/services/supernote/parser.rs:183-187` (and `import.rs:41` reads metadata first but does not use it for this) | `File::open` runs before the `is_file()` check. The dialog filter is advisory, and opening a FIFO read-only blocks until a writer appears. | The user picks a named pipe (or a path that is one behind a symlink): the blocking task never returns, the command never resolves and the thread is held until exit. Requires the user to pick such a file; check `symlink_metadata` / `metadata().is_file()` before opening. | fixed (`a_folder_is_not_a_note_file`; `is_file` checked before open) |

### Suggested direction (for the Developer, not prescriptive)

- S1: do not keep file text in the model. `Protocol::Other` needs no payload
  (or a value truncated to a few dozen characters), and warnings should be
  capped in count and length before they reach the report and the front matter.
- S1-S3 share one root cause, block aliasing. Rejecting a footer that lists
  the same page address twice (and a duplicate `PAGE<n>` key), or parsing each
  distinct block address once, removes the multiplier; a per-file budget for
  total metadata bytes parsed and for total bytes written, plus a cancel flag
  checked per page, bounds what remains.
- Each needs a regression test with a hostile file (tests currently cover
  out-of-range addresses and an oversized block, not aliasing or long values).

## Checked, no finding

- Session gate: all four commands start with `require_session(&active)?;`
  (`commands/supernote.rs:51`, `:89`, `:107`, `:129`), are registered in
  `lib.rs`, and `supernote` was added to the source map used by
  `every_registered_command_is_gated`, so the test covers them.
- No path crosses IPC: arguments are `doc_id: u64`, `page: u32`,
  `Option<u64>`. Sources come only from the backend-owned dialog. The source
  path is not returned (file name only) and is not logged; the audit detail is
  counts only.
- Vault writes: `IMPORT_DIR` is a constant, the folder name is
  `notes::slugify(file stem)` (alphanumerics and `-`, Windows reserved names
  avoided, no trailing dot/space), page names are `page-NNN.png`. Every target
  goes through `notes::resolve_in_vault` again at write time and
  `fsx::atomic_write`; a `notes` symlink leading out of the vault is refused
  before anything is probed or created (test
  `import_refuses_a_notes_folder_that_leads_out_of_the_vault`). An existing
  entry, including a dangling symlink, is skipped rather than reused
  (`import.rs:117`). No regression of B-H1 seen in this change.
- Rollback removes only the folder this import created; `remove_dir_all` on a
  path that has become a symlink removes the link, not its target.
- Bounds: `block_range` uses `checked_add` and `slice::get`; the direct
  indexing in `parse` (`:211`, `:217`) is guarded by the length check on
  `:211`; `Meta::parse` indices stay inside `payload`. `paint_rle` clips every
  run to the canvas and stops once it is full, so bitmap decoding is bounded by
  the page size regardless of stream length. Page size never comes from the
  file. `parse_address` cannot overflow.
- PNG layers: dimensions are checked against the page before the output buffer
  is allocated (at most 4 bytes per pixel after `normalize_to_color8`), the
  decoder's default 64 MiB limits apply, and the pixel slice is taken with
  `get`.
- Front matter: title and warnings pass through `notes::yaml_quote`, which
  escapes quotes, backslashes, newlines and control characters; the body is
  built from fixed strings and numbers only.
- Rendering: the viewer and the Settings block render strings as React text
  and the page as `<img src="data:image/png;base64,...">` produced by the
  backend's own PNG encoder. No `dangerouslySetInnerHTML`, no Markdown or
  Mermaid path. `tauri.conf.json` and `capabilities/` are unmodified, so CSP
  and capabilities are not widened and the asset protocol stays off.
- Secrets, network, hooks, process spawning: none touched. `png` was already
  in `Cargo.lock` (0.17.16); the change only makes it a direct dependency.
- Audit: `supernote_import` added to `CLIENT_AUDIT_ACTIONS`.
- M5 (calendar SSRF): unrelated code, untouched.

## Not checked

- No real `.note` file exists on this machine (tasks.md 3.5), so the container
  layout assumptions and behaviour on genuine device files are untested here.
- Nothing was run inside the app: no Tauri runtime, no native dialog, no
  lock / unlock cycle. S4 and S5 are from reading the code; the picker
  re-opening after unlock in S4 is an inference.
- `pnpm check` and `scripts/check-ipc-wiki.mjs` were not re-run; the reported
  result was taken as given.
- Windows and macOS behaviour (dialog `FilePath` to path conversion, NTFS
  specifics) was not exercised; the slug and file names produced contain no
  characters those rules are about.
- The `png` 0.17.16 decoder was not fuzzed or audited beyond its limits and the
  buffer-size path used here.
- Wiki pages other than `ipc-api.md` "Supernote" were only skimmed. The wiki
  section matches the code, but it does not state S1-S3's missing limits.
- The unrelated uncommitted work (`commands/sync.rs`, `services/git.rs`,
  `features/notes/*`, `features/sync/*`, `lib/api/sync.ts`) is out of scope.
- This is a same-family review (`homogeneous: true`); it does not count as the
  cross-model review. The Codex review named in tasks.md 3.3 is still required.
