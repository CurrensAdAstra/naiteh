import { type Editor, type JSONContent } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type NodeViewProps } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { eventHasFiles, filesFromClipboard, uploadAndInsert } from "../lib/editorAttachmentDrop";
import { replaceBody, splitFrontMatterBody } from "../lib/frontMatter";
import { clipboardToText } from "../lib/htmlToMarkdown";
import { replaceWholeDocument, useEditorStore, type BlockEditorBridge } from "../state/editorStore";
import { selectClippingConfig, useSettingsStore } from "../state/settingsStore";
import { BlockMarkdownCodec, blockExtensions, RawMarkdown } from "./blockMarkdown";
import { MarkdownViewer } from "./MarkdownViewer";
import styles from "./BlockEditor.module.css";

function MarkdownBlock({ node, updateAttributes, editor }: NodeViewProps) {
  const [editing, setEditing] = useState(false);
  const path = useEditorStore((s) => s.open?.source.relPath ?? "notes/untitled.md");
  const source = String(node.attrs.source);
  const label = /^\s*```mermaid\b|^\s*~~~mermaid\b/.test(source) ? "Diagram"
    : /^\s*\$\$|^\s*```math\b/.test(source) ? "Equation" : "Markdown block";
  return (
    <NodeViewWrapper className={styles.markdownBlock}>
      <div contentEditable={false}>
        <div className={styles.blockHeading}>
          <span data-drag-handle className={styles.dragHandle} aria-label="Drag Markdown block">⠿</span>
          <strong>{label}</strong>
          <button type="button" onClick={() => setEditing((value) => !value)}>{editing ? "Hide source" : "Edit source"}</button>
        </div>
        {editing && <textarea aria-label={`${label} source`} value={source} spellCheck={false}
          onChange={(event) => { if (editor.isEditable) updateAttributes({ source: event.currentTarget.value }); }} />}
        <MarkdownViewer content={source} docRelPath={path} preview
          onChange={(next) => { if (editor.isEditable) updateAttributes({ source: next }); }}
          onStartEditing={() => setEditing(true)} />
      </div>
    </NodeViewWrapper>
  );
}

const RichMarkdownBlock = RawMarkdown.extend({
  addNodeView: () => ReactNodeViewRenderer(MarkdownBlock),
});

/** IDs on inserted fragments must not alias the current document's originals. */
function withoutSourceIds(node: JSONContent): JSONContent {
  return {
    ...node,
    ...(node.attrs ? { attrs: { ...node.attrs, sourceId: null } } : {}),
    ...(node.content ? { content: node.content.map(withoutSourceIds) } : {}),
  };
}

function insertMarkdown(editor: Editor, markdown: string): boolean {
  if (!editor.isEditable) return false;
  const parsed = new BlockMarkdownCodec().parse(markdown, editor);
  const nodes = (parsed.content ?? []).map(withoutSourceIds);
  if (nodes.at(-1)?.type === "rawMarkdown") nodes.push({ type: "paragraph" });
  return editor.chain().focus().insertContent(nodes).run();
}

function moveBlock(editor: Editor, direction: -1 | 1) {
  const { doc, selection } = editor.state;
  const index = selection.$from.index(0);
  const other = index + direction;
  if (other < 0 || other >= doc.childCount) return;
  const start = Math.min(index, other);
  let from = 0;
  for (let i = 0; i < start; i++) from += doc.child(i).nodeSize;
  const first = doc.child(start);
  const second = doc.child(start + 1);
  const transaction = editor.state.tr.replaceWith(from, from + first.nodeSize + second.nodeSize, Fragment.fromArray([second, first]));
  const target = direction === -1 ? from : from + second.nodeSize;
  transaction.setSelection(Selection.near(transaction.doc.resolve(target + 1))).scrollIntoView();
  editor.view.dispatch(transaction);
  editor.commands.focus();
}

const INSERTS = ["Paragraph", "Heading", "Bullet list", "Numbered list", "Checklist", "Quote", "Code block", "Table", "Equation", "Diagram"] as const;
type Insert = typeof INSERTS[number];

function applyBlock(editor: Editor, kind: Insert) {
  const chain = editor.chain().focus();
  switch (kind) {
    case "Paragraph": chain.setParagraph().run(); break;
    case "Heading": chain.toggleHeading({ level: 2 }).run(); break;
    case "Bullet list": chain.toggleBulletList().run(); break;
    case "Numbered list": chain.toggleOrderedList().run(); break;
    case "Checklist": chain.toggleTaskList().run(); break;
    case "Quote": chain.toggleBlockquote().run(); break;
    case "Code block": chain.toggleCodeBlock().run(); break;
    case "Table": chain.insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run(); break;
    case "Equation": insertMarkdown(editor, "$$\nE = mc^2\n$$"); break;
    case "Diagram": insertMarkdown(editor, "```mermaid\nflowchart LR\n  Idea --> Note\n```"); break;
  }
}

interface Props {
  docKey: string;
  content: string;
  active: boolean;
  scratchpad: boolean;
  onError: (message: string | null) => void;
}

export function BlockEditor({ docKey, content, active, scratchpad, onError }: Props) {
  const latest = useRef({ docKey, active, content, onError });
  latest.current = { docKey, active, content, onError };
  const codec = useRef(new BlockMarkdownCodec());
  const lastBody = useRef<string | null>(null);
  const [insertOpen, setInsertOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const extensions = useMemo(() => blockExtensions(RichMarkdownBlock), []);
  const editorRef = useRef<Editor | null>(null);
  const editor = useEditor({
    immediatelyRender: false,
    extensions,
    content: "",
    editable: active,
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: { "aria-label": scratchpad ? "Scratchpad blocks" : "Block editor", role: "textbox", "aria-multiline": "true" },
      handleClick: (_view, _pos, event) => {
        if (event.target instanceof Element && event.target.closest("a")) { event.preventDefault(); return true; }
        return false;
      },
      handleKeyDown: (_view, event) => {
        const current = editorRef.current;
        if (event.key === "/" && !event.ctrlKey && !event.metaKey && current?.isActive("paragraph") && current.state.selection.$from.parent.textContent === "") {
          setInsertOpen(true);
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const current = editorRef.current;
        if (!latest.current.active) return true;
        const files = filesFromClipboard(event.clipboardData);
        if (files.length > 0) { void uploadAndInsert(files, latest.current.onError); return true; }
        if (current?.isActive("codeBlock")) return false;
        const data = event.clipboardData;
        if (data === null || current === null) return false;
        const text = clipboardToText(data, selectClippingConfig(useSettingsStore.getState())) ?? data.getData("text/plain");
        return text !== "" ? insertMarkdown(current, text) : false;
      },
      handleDrop: (_view, event) => {
        const files = event.dataTransfer?.files;
        if (!files?.length) return false;
        if (latest.current.active) void uploadAndInsert(Array.from(files), latest.current.onError);
        return true;
      },
      handleDOMEvents: { dragover: (_view, event) => {
        if (!eventHasFiles(event.dataTransfer)) return false;
        event.preventDefault(); return true;
      } },
    },
    onUpdate: ({ editor: current }) => {
      const state = useEditorStore.getState();
      if (!latest.current.active || lastBody.current === null || state.open?.key !== latest.current.docKey) return;
      const body = codec.current.serialize(current);
      lastBody.current = body;
      const next = replaceBody(state.open.content, body);
      if (next !== state.open.content) replaceWholeDocument(next);
    },
  });
  editorRef.current = editor;

  useEffect(() => {
    if (editor === null || editor.isDestroyed) return;
    const body = splitFrontMatterBody(content).body;
    if (lastBody.current === body) return;
    let cancelled = false;
    // React node views use flushSync on creation. Apply external replacements
    // after the commit, and discard queued work when a newer document arrives.
    queueMicrotask(() => {
      const current = useEditorStore.getState().open;
      if (cancelled || editor.isDestroyed || current?.key !== docKey || splitFrontMatterBody(current.content).body !== body) return;
      const previous = editor.state.selection.from;
      lastBody.current = body;
      editor.chain().setContent(codec.current.parse(body, editor), { emitUpdate: false }).setMeta("addToHistory", false).run();
      editor.view.dispatch(editor.state.tr.setSelection(Selection.near(editor.state.doc.resolve(Math.min(previous, editor.state.doc.content.size)))));
    });
    return () => { cancelled = true; };
  }, [content, docKey, editor]);

  useEffect(() => {
    if (editor === null || editor.isDestroyed) return;
    editor.setEditable(active, false);
    if (!active) setInsertOpen(false);
    editor.setOptions({ editorProps: { ...editor.options.editorProps, attributes: {
      "aria-label": scratchpad ? "Scratchpad blocks" : "Block editor", role: "textbox", "aria-multiline": "true",
    } } });
    if (active) editor.commands.focus();
  }, [active, editor, scratchpad]);

  useEffect(() => {
    if (editor === null || editor.isDestroyed) return;
    const bridge: BlockEditorBridge = {
      key: docKey,
      insertMarkdown: (text) => !editor.isDestroyed && latest.current.active && insertMarkdown(editor, text),
      focusEnd: () => {
        // Apply an AI append before moving the visible cursor to its end.
        const current = useEditorStore.getState().open;
        if (editor.isDestroyed || current?.key !== docKey) return;
        const body = splitFrontMatterBody(current.content).body;
        if (lastBody.current !== body) {
          lastBody.current = body;
          editor.chain().setContent(codec.current.parse(body, editor), { emitUpdate: false }).setMeta("addToHistory", false).run();
        }
        if (latest.current.active) editor.commands.focus("end");
      },
    };
    useEditorStore.getState().setBlockEditor(bridge);
    return () => { if (useEditorStore.getState().blockEditor === bridge) useEditorStore.getState().setBlockEditor(null); };
  }, [docKey, editor]);

  useEffect(() => {
    if (insertOpen) menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, [insertOpen]);

  if (editor === null) return <p role="status">Loading block editor…</p>;
  const run = (kind: Insert) => {
    if (!active || !editor.isEditable) return;
    setInsertOpen(false);
    applyBlock(editor, kind);
  };
  const selectedType: Insert = editor.isActive("taskList") ? "Checklist" : editor.isActive("bulletList") ? "Bullet list"
    : editor.isActive("orderedList") ? "Numbered list" : editor.isActive("heading") ? "Heading"
    : editor.isActive("blockquote") ? "Quote" : editor.isActive("codeBlock") ? "Code block" : "Paragraph";
  return (
    <div className={styles.panel} data-testid="block-editor" {...(!active ? { inert: "" } : {})}>
      <div className={styles.toolbar} role="toolbar" aria-label="Block formatting">
        <select aria-label="Block type" value={selectedType} disabled={!active} onChange={(e) => run(e.currentTarget.value as Insert)}>
          {INSERTS.slice(0, 7).map((kind) => <option key={kind}>{kind}</option>)}
        </select>
        {([
          ["Bold", editor.isActive("bold"), () => editor.chain().focus().toggleBold().run()],
          ["Italic", editor.isActive("italic"), () => editor.chain().focus().toggleItalic().run()],
          ["Strike", editor.isActive("strike"), () => editor.chain().focus().toggleStrike().run()],
          ["Inline code", editor.isActive("code"), () => editor.chain().focus().toggleCode().run()],
        ] as const).map(([label, pressed, action]) => <button type="button" key={label} aria-pressed={pressed} disabled={!active}
          onMouseDown={(e) => e.preventDefault()} onClick={action}>{label}</button>)}
        <button type="button" disabled={!active || !editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}>Undo</button>
        <button type="button" disabled={!active || !editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}>Redo</button>
        <button type="button" disabled={!active} onMouseDown={(e) => e.preventDefault()} onClick={() => moveBlock(editor, -1)}>Move block up</button>
        <button type="button" disabled={!active} onMouseDown={(e) => e.preventDefault()} onClick={() => moveBlock(editor, 1)}>Move block down</button>
        <button type="button" disabled={!active} aria-haspopup="menu" aria-expanded={insertOpen} onClick={() => setInsertOpen((value) => !value)}>Insert block</button>
      </div>
      {insertOpen && <div className={styles.insertMenu} role="menu" aria-label="Insert block" ref={menuRef}
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.preventDefault(); setInsertOpen(false); editor.commands.focus(); }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
          }
        }}>
        {INSERTS.map((kind) => <button type="button" role="menuitem" key={kind} onClick={() => run(kind)}>{kind}</button>)}
      </div>}
      <p className={styles.hint}>Type / in an empty paragraph to insert a block. Markdown is saved automatically.</p>
      <div className={styles.content}>
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
