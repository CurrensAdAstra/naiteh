import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/api/supernote", () => ({
  supernoteOpen: vi.fn(),
  supernotePage: vi.fn(),
  supernoteClose: vi.fn(() => Promise.resolve()),
  supernoteImport: vi.fn(),
  listenSupernoteImportProgress: vi.fn(() => Promise.resolve(() => {})),
}));
vi.mock("../../../lib/api/auth", () => ({
  authLogAction: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../../lib/openDocument", () => ({
  openDocument: vi.fn(() => Promise.resolve(true)),
  targetForRelPath: (relPath: string) => ({ kind: "note", relPath }),
}));

import {
  supernoteClose,
  supernoteImport,
  supernoteOpen,
  supernotePage,
} from "../../../lib/api/supernote";
import { openDocument } from "../../../lib/openDocument";
import { useUIStore } from "../../../state/uiStore";
import { useVaultContentStore } from "../../../state/vaultContentStore";
import { SupernoteViewer } from "../SupernoteViewer";

const mockedOpen = vi.mocked(supernoteOpen);
const mockedPage = vi.mocked(supernotePage);
const mockedClose = vi.mocked(supernoteClose);
const mockedImport = vi.mocked(supernoteImport);

const doc = {
  docId: 7,
  fileName: "Meeting 12.note",
  pageCount: 3,
  pageWidth: 1404,
  pageHeight: 1872,
};

beforeEach(() => {
  vi.clearAllMocks();
  useUIStore.setState({ supernoteViewerOpen: true });
  mockedOpen.mockResolvedValue(doc);
  mockedPage.mockImplementation((_id, page) =>
    Promise.resolve(`data:image/png;base64,PAGE${page}`),
  );
});

async function opened() {
  render(<SupernoteViewer />);
  await screen.findByTestId("supernote-viewer");
  await waitFor(() =>
    expect(screen.getByTestId("supernote-page")).toHaveAttribute(
      "src",
      "data:image/png;base64,PAGE0",
    ),
  );
}

describe("SupernoteViewer", () => {
  it("opens the picked file and pages through it", async () => {
    await opened();
    expect(screen.getByText("Meeting 12.note")).toBeInTheDocument();
    expect(screen.getByTestId("supernote-page-label")).toHaveTextContent("Page 1 of 3");
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();

    const next = screen.getByRole("button", { name: "Next page" });
    fireEvent.click(next);
    fireEvent.click(next);
    await waitFor(() =>
      expect(screen.getByTestId("supernote-page")).toHaveAttribute(
        "src",
        "data:image/png;base64,PAGE2",
      ),
    );
    expect(screen.getByTestId("supernote-page-label")).toHaveTextContent("Page 3 of 3");
    expect(next).toBeDisabled();
    expect(mockedPage).toHaveBeenLastCalledWith(7, 2);
  });

  it("shows nothing and closes when the picker is dismissed", async () => {
    mockedOpen.mockRejectedValue({ kind: "Cancelled", message: "Cancelled" });
    render(<SupernoteViewer />);
    await waitFor(() => expect(useUIStore.getState().supernoteViewerOpen).toBe(false));
    expect(screen.queryByTestId("supernote-viewer")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reports a file that is not a Supernote note", async () => {
    mockedOpen.mockRejectedValue({
      kind: "Validation",
      message: "this is not a Supernote note file",
    });
    render(<SupernoteViewer />);
    expect(await screen.findByRole("alert")).toHaveTextContent("not a Supernote note file");
    expect(useUIStore.getState().supernoteViewerOpen).toBe(true);
  });

  it("zooms in, out and resets", async () => {
    await opened();
    const label = screen.getByTestId("supernote-zoom-label");
    expect(label).toHaveTextContent("100%");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(label).toHaveTextContent("125%");
    expect(screen.getByTestId("supernote-page")).toHaveStyle({ width: "125%" });
    fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
    expect(label).toHaveTextContent("100%");
    for (let i = 0; i < 5; i++) {
      fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    }
    expect(label).toHaveTextContent("50%");
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeDisabled();
  });

  it("ignores a page that arrives after the user moved on", async () => {
    await opened();
    let resolveSlow: (v: string) => void = () => {};
    mockedPage.mockImplementationOnce(
      () => new Promise<string>((r) => (resolveSlow = r)),
    );
    const next = screen.getByRole("button", { name: "Next page" });
    fireEvent.click(next); // page 1: slow
    fireEvent.click(next); // page 2: fast
    await waitFor(() =>
      expect(screen.getByTestId("supernote-page")).toHaveAttribute(
        "src",
        "data:image/png;base64,PAGE2",
      ),
    );
    resolveSlow("data:image/png;base64,STALE");
    await Promise.resolve();
    expect(screen.getByTestId("supernote-page")).toHaveAttribute(
      "src",
      "data:image/png;base64,PAGE2",
    );
  });

  it("imports the open file without another picker and can open the note", async () => {
    mockedImport.mockResolvedValue({
      importedCount: 1,
      failedCount: 0,
      notes: [
        {
          sourceTitle: "Meeting 12",
          relPath: "notes/supernote/meeting-12/index.md",
          pageCount: 3,
          warnings: [],
        },
      ],
      errors: [],
    });
    await opened();
    fireEvent.click(screen.getByRole("button", { name: "Import into vault" }));
    await waitFor(() => expect(mockedImport).toHaveBeenCalledWith(7));
    expect(await screen.findByTestId("supernote-imported")).toHaveTextContent(
      "notes/supernote/meeting-12/index.md",
    );
    fireEvent.click(screen.getByRole("button", { name: "Open note" }));
    await waitFor(() =>
      expect(openDocument).toHaveBeenCalledWith({
        kind: "note",
        relPath: "notes/supernote/meeting-12/index.md",
      }),
    );
    await waitFor(() => expect(useUIStore.getState().supernoteViewerOpen).toBe(false));
    expect(mockedClose).toHaveBeenCalledWith(7);
  });

  it("shows why an import failed", async () => {
    mockedImport.mockResolvedValue({
      importedCount: 0,
      failedCount: 1,
      notes: [],
      errors: ["Meeting 12: disk full"],
    });
    await opened();
    fireEvent.click(screen.getByRole("button", { name: "Import into vault" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
  });

  it("Escape closes it and the arrow keys turn pages (code review R1)", async () => {
    await opened();
    const dialog = screen.getByTestId("supernote-viewer");
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    await waitFor(() =>
      expect(screen.getByTestId("supernote-page-label")).toHaveTextContent("Page 2 of 3"),
    );
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    await waitFor(() =>
      expect(screen.getByTestId("supernote-page-label")).toHaveTextContent("Page 1 of 3"),
    );
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(useUIStore.getState().supernoteViewerOpen).toBe(false));
    expect(mockedClose).toHaveBeenCalledWith(7);
  });

  it("an import refreshes the vault lists (code review R2)", async () => {
    mockedImport.mockResolvedValue({
      importedCount: 1,
      failedCount: 0,
      notes: [{ sourceTitle: "M", relPath: "notes/supernote/m/index.md", pageCount: 3, warnings: [] }],
      errors: [],
    });
    await opened();
    const before = useVaultContentStore.getState().version;
    fireEvent.click(screen.getByRole("button", { name: "Import into vault" }));
    await screen.findByTestId("supernote-imported");
    expect(useVaultContentStore.getState().version).toBeGreaterThan(before);
  });

  it("releases the document when it is unmounted, e.g. on app lock (R3 / S4)", async () => {
    const { unmount } = render(<SupernoteViewer />);
    await screen.findByTestId("supernote-viewer");
    unmount();
    expect(mockedClose).toHaveBeenCalledWith(7);
    expect(useUIStore.getState().supernoteViewerOpen).toBe(false);
  });

  it("a file picked after the viewer is gone is released, not shown", async () => {
    let resolveOpen: (d: typeof doc) => void = () => {};
    mockedOpen.mockReturnValue(new Promise((r) => (resolveOpen = r)));
    const { unmount } = render(<SupernoteViewer />);
    unmount();
    resolveOpen(doc);
    await waitFor(() => expect(mockedClose).toHaveBeenCalledWith(7));
    expect(useUIStore.getState().supernoteViewerOpen).toBe(false);
  });

  it("reports a page that cannot be rendered and a note that cannot be opened", async () => {
    await opened();
    mockedPage.mockRejectedValueOnce({ kind: "NotFound", message: "page 2" });
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("page 2");

    mockedImport.mockResolvedValue({
      importedCount: 1,
      failedCount: 0,
      notes: [{ sourceTitle: "M", relPath: "notes/supernote/m/index.md", pageCount: 3, warnings: [] }],
      errors: [],
    });
    fireEvent.click(screen.getByRole("button", { name: "Import into vault" }));
    await screen.findByTestId("supernote-imported");
    vi.mocked(openDocument).mockRejectedValueOnce({ kind: "Io", message: "unreadable" });
    fireEvent.click(screen.getByRole("button", { name: "Open note" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("unreadable");
    expect(useUIStore.getState().supernoteViewerOpen).toBe(true);
  });

  it("Close releases the document", async () => {
    await opened();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(mockedClose).toHaveBeenCalledWith(7);
    expect(useUIStore.getState().supernoteViewerOpen).toBe(false);
  });
});
