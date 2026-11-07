import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("mermaid", () => ({ default: { initialize: vi.fn(), render: vi.fn() } }));
import mermaid from "mermaid";
import { renderMermaid } from "../renderMermaid";

beforeEach(() => { vi.mocked(mermaid.render).mockReset(); vi.mocked(mermaid.initialize).mockClear(); });

describe("renderMermaid", () => {
  it("rejects image shapes before Mermaid can fetch an external resource", async () => {
    await expect(renderMermaid('flowchart LR\n A@{ img: "https://remote/pixel" }')).rejects.toThrow("Image nodes are not supported");
    expect(mermaid.render).not.toHaveBeenCalled();
  });

  it("uses strict, explicit rendering and returns sanitized SVG", async () => {
    vi.mocked(mermaid.render).mockResolvedValue({ svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="bad()"><script>bad()</script><image href="https://remote/pixel"/><g><text>Idea</text></g></svg>', diagramType: "flowchart" });
    const svg = await renderMermaid("flowchart LR\n A --> B");
    expect(mermaid.initialize).toHaveBeenCalledWith(expect.objectContaining({ securityLevel: "strict", startOnLoad: false, htmlLabels: false }));
    expect(svg).toContain("<text>Idea</text>");
    expect(svg).not.toMatch(/script|onload|image|href/);
  });

  it("continues rendering after an invalid diagram", async () => {
    vi.mocked(mermaid.render).mockRejectedValueOnce(new Error("Invalid diagram"));
    vi.mocked(mermaid.render).mockResolvedValueOnce({ svg: "<svg><text>Valid</text></svg>", diagramType: "flowchart" });
    await expect(renderMermaid("invalid")).rejects.toThrow("Invalid diagram");
    await expect(renderMermaid("flowchart LR\n A --> B")).resolves.toContain("Valid");
  });
});
