import { useEffect, useState } from "react";

import { renderMermaid } from "../lib/renderMermaid";
import { formatAppError } from "../lib/types";
import { useSettingsStore } from "../state/settingsStore";
import styles from "./MarkdownViewer.module.css";

export function MermaidDiagram({ source }: { source: string }) {
  const appearance = useSettingsStore((s) => s.config?.appearance);
  const [result, setResult] = useState<{ source: string; svg?: string; error?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void renderMermaid(source).then(
        (svg) => { if (!cancelled) setResult({ source, svg }); },
        (e: unknown) => { if (!cancelled) setResult({ source, error: formatAppError(e) }); },
      );
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [source, appearance]);

  const current = result?.source === source ? result : null;
  return (
    <figure className={styles.diagram} aria-label="Mermaid diagram">
      {current?.svg !== undefined ? (
        <div className={styles.diagramSvg} role="img" aria-label="Rendered Mermaid diagram" dangerouslySetInnerHTML={{ __html: current.svg }} />
      ) : current?.error !== undefined ? (
        <p className={styles.diagramError} role="alert">Couldn’t render diagram: {current.error}</p>
      ) : <p role="status">Rendering diagram…</p>}
      <details open={current?.error !== undefined}>
        <summary>Diagram source</summary>
        <pre><code>{source}</code></pre>
      </details>
    </figure>
  );
}
