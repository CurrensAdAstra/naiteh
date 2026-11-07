import { Extension, Node, type Editor, type JSONContent } from "@tiptap/core";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { marked } from "marked";

const BLOCK_TYPES = ["paragraph", "heading", "bulletList", "orderedList", "taskList", "blockquote", "codeBlock", "horizontalRule", "table", "rawMarkdown"];

/** Opaque Markdown is editable as source, and never silently flattened to text. */
export const RawMarkdown = Node.create({
  name: "rawMarkdown",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({ source: { default: "", rendered: false } }),
  parseHTML: () => [],
  renderHTML: ({ node }) => ["pre", ["code", String(node.attrs.source)]],
  renderText: ({ node }) => String(node.attrs.source),
  renderMarkdown: (node) => String(node.attrs?.source ?? ""),
});

const SourceIdentity = Extension.create({
  name: "sourceIdentity",
  addGlobalAttributes: () => [{
    types: BLOCK_TYPES,
    attributes: { sourceId: { default: null, rendered: false, parseHTML: () => null } },
  }],
});

export function blockExtensions(raw = RawMarkdown) {
  return [
    StarterKit.configure({
      underline: false,
      trailingNode: false,
      link: { openOnClick: false, autolink: false, linkOnPaste: false },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Table,
    TableRow,
    // Markdown cells can contain exactly one text block.
    TableCell.extend({ content: "paragraph" }),
    TableHeader.extend({ content: "paragraph" }),
    raw,
    SourceIdentity,
    Markdown,
  ];
}

interface OriginalBlock {
  raw: string;
  signature: string;
  index: number;
}

/** Preserve untouched blocks verbatim, including syntax the rich schema lacks. */
export class BlockMarkdownCodec {
  private originals = new Map<number, OriginalBlock>();
  private nextId = 0;
  private eol = "\n";

  parse(body: string, editor: Editor): JSONContent {
    this.originals.clear();
    this.eol = body.includes("\r\n") ? "\r\n" : "\n";
    const normalized = body.replace(/\r\n/g, "\n");
    const tokens = marked.lexer(normalized, { gfm: true });
    const blocks: JSONContent[] = [];
    let cursor = 0;
    let originalCursor = 0;

    const take = (length: number) => {
      const from = originalCursor;
      for (let i = 0; i < length; i++) {
        if (body[originalCursor] === "\r" && body[originalCursor + 1] === "\n") originalCursor++;
        originalCursor++;
      }
      cursor += length;
      return body.slice(from, originalCursor);
    };
    const add = (node: JSONContent, raw: string) => {
      const id = ++this.nextId;
      node.attrs = { ...node.attrs, sourceId: id };
      const canonical = editor.schema.nodeFromJSON(node).toJSON() as JSONContent;
      this.originals.set(id, { raw, signature: JSON.stringify(canonical), index: blocks.length });
      blocks.push(canonical);
    };
    const opaque = (raw: string) => add({ type: "rawMarkdown", attrs: { source: raw } }, raw);

    if (body.trim() === "") {
      add({ type: "paragraph" }, body);
      return { type: "doc", content: blocks };
    }

    // Reference definitions and footnotes need their document-wide context.
    if (Object.keys(tokens.links).length > 0 || /^ {0,3}\[\^[^\]]+\]:/m.test(body)) {
      opaque(body);
    } else {
      for (const token of tokens) {
        const at = normalized.indexOf(token.raw, cursor);
        if (at < cursor) {
          this.originals.clear();
          blocks.length = 0;
          opaque(body);
          return { type: "doc", content: blocks };
        }
        if (at > cursor) opaque(take(at - cursor));
        const raw = take(token.raw.length);
        if (token.type === "space" && blocks.length > 0) {
          const previous = this.originals.get(Number(blocks.at(-1)?.attrs?.sourceId));
          if (previous) previous.raw += raw;
          continue;
        }
        const supported = ["paragraph", "heading", "list", "blockquote", "code", "hr", "table"].includes(token.type);
        // These forms are rendered by the shared viewer in a source-editable node.
        const special = /<\/?[a-z!]|!\[|\[\[|\$|^\s*```(?:mermaid|math)\b|^\s*~~~(?:mermaid|math)\b/i.test(raw);
        if (!supported || special) { opaque(raw); continue; }
        try {
          const parsed = editor.markdown!.parse(raw).content ?? [];
          if (parsed.length === 1) add(parsed[0]!, raw);
          else opaque(raw);
        } catch {
          opaque(raw);
        }
      }
      if (cursor < normalized.length) opaque(take(normalized.length - cursor));
    }
    if (blocks.length === 0) add({ type: "paragraph" }, body);
    return { type: "doc", content: blocks };
  }

  serialize(editor: Editor): string {
    const seen = new Set<number>();
    let output = "";
    let previous: { original: OriginalBlock | undefined; unchanged: boolean } | null = null;
    for (const node of editor.getJSON().content ?? []) {
      const id = Number(node.attrs?.sourceId);
      const original = seen.has(id) ? undefined : this.originals.get(id);
      seen.add(id);
      const unchanged = original?.signature === JSON.stringify(node);
      let raw: string;
      if (unchanged && original) raw = original.raw;
      else if (node.type === "rawMarkdown") raw = String(node.attrs?.source ?? "");
      else {
        raw = editor.markdown!.serialize({ type: "doc", content: [node] }).replace(/\r?\n/g, this.eol);
        const suffix = original?.raw.match(/(?:\r?\n)[\t \r\n]*$/)?.[0];
        if (suffix && !raw.endsWith(suffix)) raw = raw.replace(/[\r\n]+$/, "") + suffix;
      }
      const adjacentUntouched = unchanged && previous?.unchanged && original && previous.original && original.index === previous.original.index + 1;
      if (previous !== null && !adjacentUntouched) {
        if (!output.endsWith(this.eol)) output += this.eol;
        if (!output.endsWith(this.eol + this.eol) && !raw.startsWith(this.eol)) output += this.eol;
      }
      output += raw;
      previous = { original, unchanged };
    }
    return output;
  }
}
