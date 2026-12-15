import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import { invoke } from "./invoke";

import type { SupernoteDoc, SupernoteImportReport } from "../types";

/**
 * Opens a native picker for one Supernote `.note` file and loads it as
 * the viewer's open document. The webview only gets a `docId`; the file
 * path stays in the backend.
 *
 * Throws `AppError.Cancelled` when the dialog is dismissed and
 * `AppError.Validation` when the file is not a readable `.note` file.
 */
export function supernoteOpen(): Promise<SupernoteDoc> {
  return invoke<SupernoteDoc>("supernote_open");
}

/** Page `page` (0-based) of the open document as a PNG `data:` URL. */
export function supernotePage(docId: number, page: number): Promise<string> {
  return invoke<string>("supernote_page", { docId, page });
}

/** Release the open document. A stale `docId` is ignored. */
export function supernoteClose(docId: number): Promise<void> {
  return invoke<void>("supernote_close", { docId });
}

/**
 * Import `.note` files into the active vault as
 * `notes/supernote/<slug>/index.md` with one PNG per page. With a
 * `docId` the viewer's open document is imported; with `null` a native
 * multi-file picker opens (`AppError.Cancelled` when dismissed).
 * Per-file failures are listed in `report.errors`.
 */
export function supernoteImport(
  docId: number | null,
): Promise<SupernoteImportReport> {
  return invoke<SupernoteImportReport>("supernote_import", { docId });
}

/** Per-page progress pushed by the backend during an import. */
export interface SupernoteImportProgress {
  fileIndex: number;
  totalFiles: number;
  fileName: string;
  pageDone: number;
  pageTotal: number;
}

/** Subscribe to import progress. Returns the unlisten function. */
export function listenSupernoteImportProgress(
  handler: (progress: SupernoteImportProgress) => void,
): Promise<UnlistenFn> {
  return listen<SupernoteImportProgress>("supernote-import-progress", (event) =>
    handler(event.payload),
  );
}
