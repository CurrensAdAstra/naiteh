import DOMPurify from "dompurify";

let sequence = 0;
let queue: Promise<unknown> = Promise.resolve();

/** Mermaid has shared rendering state; serialize work and load it on demand. */
export function renderMermaid(source: string): Promise<string> {
  // Image shapes load their URL while measuring, before SVG sanitization.
  // Keep diagram rendering local, just like Markdown's image policy.
  if (/(?:\bimg\b|["']img["'])\s*:/i.test(source)) {
    return Promise.reject(new Error("Image nodes are not supported in diagrams. Use a Markdown attachment instead."));
  }
  const work = queue.then(async () => {
    const { default: mermaid } = await import("mermaid");
    const tokens = getComputedStyle(document.documentElement);
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      htmlLabels: false,
      theme: "base",
      fontFamily: tokens.getPropertyValue("--font-ui").trim(),
      themeVariables: {
        primaryColor: tokens.getPropertyValue("--color-bg-listpanel").trim(),
        primaryTextColor: tokens.getPropertyValue("--color-text-primary").trim(),
        primaryBorderColor: tokens.getPropertyValue("--color-border-strong").trim(),
        lineColor: tokens.getPropertyValue("--color-text-secondary").trim(),
        background: tokens.getPropertyValue("--color-bg-editor").trim(),
      },
      secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "maxEdges", "suppressErrorRendering", "htmlLabels"],
    });
    const { svg } = await mermaid.render(`naiteh-diagram-${++sequence}`, source);
    return DOMPurify.sanitize(svg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ["foreignObject", "image", "a"],
      FORBID_ATTR: ["href", "xlink:href"],
    });
  });
  queue = work.catch(() => {});
  return work;
}
