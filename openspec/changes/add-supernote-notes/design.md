# Design: add-supernote-notes

## 1. `.note` container (read-only parser, `services/supernote/parser.rs`)

```
0        "note"                      4-byte file type ("mark" is refused)
4        "SN_FILE_VER_2020xxxx"      20-byte signature
…        blocks                      each: u32 LE length + payload
EOF-8    "tail"
EOF-4    u32 LE address of the footer block
```

A *metadata block* payload is ASCII `<KEY:VALUE>` pairs. Footer keys:
`FILE_FEATURE` (header block address) and `PAGE<n>` (page block address,
1-based, sorted numerically). Header keys used: `APPLY_EQUIPMENT`. Page keys
used: `LAYERSEQ`, `LAYERINFO`, `ORIENTATION`, and one address per layer name
(`BGLAYER`, `MAINLAYER`, `LAYER1..3`; `0` = absent). Layer keys used:
`LAYERPROTOCOL` (`RATTA_RLE` or `PNG`), `LAYERBITMAP` (address of a data
block).

Rules that make the parser safe on hostile input (NFR-SN-1):

- The whole file is read once, capped at `MAX_FILE_BYTES` = 512 MiB; every
  address/length is checked against the buffer with `checked_add` — a
  violation is `AppError::Validation`. No slice indexing without a bounds
  check, no `unwrap` on file data.
- A metadata block is at most 1 MiB and all metadata parsed for one file at
  most 16 MiB (blocks can overlap or be named twice, so the file size alone
  does not bound the work); a file has at most `MAX_PAGES` = 5000, each with
  its own number and block. An unknown `LAYERPROTOCOL` value is not kept.
- One import writes at most 64 MiB + 8 × the source size (layer bitmaps may
  be shared between pages, so the output is not bounded by the input
  otherwise). `auth_lock` and the viewer's unmount drop the open document.
- Page size never comes from a length in the file: 1404x1872, or 1920x2560
  when `APPLY_EQUIPMENT` is `N5`; swapped when `ORIENTATION` is `1090`.

## 2. Rendering (`services/supernote/render.rs`)

- Layer order: `LAYERSEQ` (top first) reversed; when absent, the reference
  app's order BGLAYER, MAINLAYER, LAYER1, LAYER2, LAYER3. A layer listed in
  `LAYERINFO` (JSON with `#` for `:`) with `isVisible: false` is skipped;
  unparsable `LAYERINFO` means all visible.
- `RATTA_RLE` decode as in `libNote.so` `uncompresseDataByRLE`: pairs
  `(code, n)`; run = `n + 1` if `n < 0x80`, else `((n & 0x7f) + 1) << 7`.
  Codes → 8-bit grey: `0x61`→0x00, `0x63`→0x9D, `0x64`→0xC9, `0x65`→0xFF,
  `0x66`→0x00, `0x67`→0x9D, `0x68`→0xC9; files whose signature is
  `SN_FILE_VER_20230015` or later add `0x9D/0x9E`→0x9D, `0xC9/0xCA`→0xC9 and
  treat any other code except `0x62` as its own grey value (anti-aliasing);
  otherwise unknown codes are transparent.
  Runs past the end of the page are clipped; a short stream leaves the rest
  transparent. Either case sets a `truncated` flag → import warning.
  A blank-template background encodes `0xFF` as 0x400 instead of 0x4000; this
  only affects a transparent-on-white layer, so the mismatch is tolerated and
  not warned for `BGLAYER`.
- `PNG` protocol (custom template background): decoded with the `png` crate
  after checking the header dimensions equal the page size; otherwise the
  layer is skipped with a warning.
- Output: 8-bit greyscale PNG. `png = "0.17"` becomes a direct dependency
  (already in `Cargo.lock` at 0.17.16 through tauri).

## 3. Interfaces

Wiki pages to update: `ipc-api.md` (commands, event, menu events),
`domain-model.md` (DTOs), `vault-and-data.md` (import layout, front matter),
`product-overview.md`, `glossary.md`.

| Command | Args | Returns |
|---|---|---|
| `supernote_open` | – (backend picker, one `.note`) | `SupernoteDoc` |
| `supernote_page` | `docId: number`, `page: number` (0-based) | `string` (`data:image/png;base64,…`) |
| `supernote_close` | `docId: number` | `()` |
| `supernote_import` | `docId: number \| null` (`null` → backend multi-file picker) | `SupernoteImportReport` |

- `SupernoteDoc { docId, fileName, pageCount, pageWidth, pageHeight }`
- `SupernoteImportReport { importedCount, failedCount, notes: SupernoteImportedNote[], errors: string[] }`
- `SupernoteImportedNote { sourceTitle, relPath, pageCount, warnings: string[] }`
- Event `supernote-import-progress { fileIndex, totalFiles, fileName, pageDone, pageTotal }` (every page).
- Menu events `menu:open-supernote`, `menu:import-supernote`.
- Audit action `supernote_import` (allow-list in `services/auth.rs`).
- Errors: dismissed picker → `Cancelled`; not a `.note` / malformed →
  `Validation`; unknown `docId` or page out of range → `NotFound`.

Managed state `SupernoteSession` (`Mutex<Option<(u64, Arc<Notebook>)>>`):
one open document, replaced by the next `supernote_open`, dropped by
`supernote_close`. `Notebook` owns the file bytes, so pages are served from
memory and the path is never re-read (no TOCTOU, no path over IPC). `docId`
is a process-wide counter.

No config key. No ADR: the decision is local to this capability (a foreign
format read by an in-tree parser, as with Evernote).

## 4. On-disk result

```
notes/supernote/<slug>/index.md
notes/supernote/<slug>/page-001.png …
```

`<slug>` = `notes::slugify(file stem)`, made unique with `-2…` like the
Evernote import. `index.md`:

```
---
title: "<file stem>"
created: <source file mtime, RFC 3339; omitted if unknown>
imported_from: supernote
import_warnings:            # only when there are any
  - "…"
---

![Page 1](page-001.png)

![Page 2](page-002.png)
```

## 5. Concurrency, paths, data loss

- All parsing/rendering runs in `fsx::run_blocking`. Rendering happens
  **outside** the vault lock; the lock is taken (blocking) once to create the
  note folder and once per page/`index.md` write, so autosave interleaves
  and memory stays at one page.
- Every target goes through `notes::resolve_in_vault` and
  `fsx::atomic_write` / `fsx::ensure_dir` (own-change bookkeeping, symlink
  containment). On any failure the new folder — which did not exist before —
  is removed (`fsx::remove_dir_all`). `index.md` is written last, so a
  half-written import never appears in the notes tree.
- The index is invalidated after each imported file.
- Windows: only slugified names and `page-NNN.png` are created.

## 6. Frontend

- `lib/api/supernote.ts`, DTO types in `lib/types.ts`.
- `uiStore`: `supernoteViewerOpen`, `requestSupernoteOpen()`,
  `closeSupernoteViewer()`, `requestSupernoteImport()` (pending action
  `supernoteImport`, opens Settings ▸ Import).
- `features/supernote/SupernoteViewer.tsx` (modal, mounted in `AppShell`):
  on open calls `supernoteOpen()`; `Cancelled` closes silently. Shows the page
  `<img>`, Prev/Next, "Page n of N", zoom (50–300 %, step 25), Import, Close
  (calls `supernoteClose`). Stale page responses are ignored.
- Settings ▸ Import gains a Supernote block (open viewer / choose files to
  import, progress, summary).
- Styles use tokens only (CI guard).
