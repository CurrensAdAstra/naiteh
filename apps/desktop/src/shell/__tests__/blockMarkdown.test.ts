import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";

import { BlockMarkdownCodec, blockExtensions } from "../blockMarkdown";
import { replaceBody } from "../../lib/frontMatter";

let editor: Editor | null = null;
afterEach(() => { editor?.destroy(); editor = null; });

function load(body: string) {
  editor = new Editor({ extensions: blockExtensions(), content: "" });
  const codec = new BlockMarkdownCodec();
  editor.commands.setContent(codec.parse(body, editor), { emitUpdate: false });
  return { codec, editor };
}

describe("block Markdown round trips", () => {
  it("starts a body after a front-matter closing fence at EOF", () => {
    expect(replaceBody("---\r\ntitle: T\r\n---", "First words")).toBe("---\r\ntitle: T\r\n---\r\nFirst words");
    expect(replaceBody("---\ntitle: T\n---", "")).toBe("---\ntitle: T\n---");
  });
  it.each([
    "# Heading\n\nA **bold** paragraph and [link](notes/a.md).\n",
    "- [ ] Task\n- [x] Done\n  - Nested\n\n1. First\n2. Second\n",
    "| A | B |\n| :--- | ---: |\n| one | two |\n",
    "> A quote\n>\n> - nested\n\n```ts\nconst value = 1;\n```\n",
    "Intro\n\n<!-- keep this -->\n\n<hr class=\"__chatgpt_plugin\">\n\n### role::user\n",
    "Inline $x^2$ and text.\n\n$$\n\\frac{a}{b}\n$$\n\n```mermaid\nflowchart LR\n A --> B\n```\n",
    "![Local](attachments/shot.png)\n\nFootnote[^one].\n\n[^one]: Keep it.\n",
    "[Reference][ref]\n\n[ref]: notes/a.md\n",
    "Use [[notes/context]] as AI context.\n",
    "# CRLF\r\n\r\nBody  \r\nnext\r\n",
    "",
    "\n\n",
  ])("opening and serializing preserves the original bytes: %s", (body) => {
    const { codec, editor } = load(body);
    expect(codec.serialize(editor)).toBe(body);
  });

  it("edits ordinary prose while keeping opaque chat, math and diagram blocks verbatim", () => {
    const opaque = '<hr class="__chatgpt_plugin">\n\n$$\nE=mc^2\n$$\n\n```mermaid\nflowchart LR\n  A-->B\n```\n';
    const { codec, editor } = load(`Original text\n\n${opaque}`);
    editor.commands.insertContentAt(1, "New ");
    const saved = codec.serialize(editor);
    expect(saved).toContain("New Original text");
    expect(saved).toContain(opaque);
    expect(editor.getText()).toContain("flowchart LR");
    expect(editor.getJSON().content?.filter((node) => node.type === "rawMarkdown")).toHaveLength(3);
  });

  it("keeps both halves when a paragraph carrying an original identity is split", () => {
    const { codec, editor } = load("First second\n");
    editor.commands.setTextSelection(6);
    editor.commands.splitBlock();
    const saved = codec.serialize(editor);
    expect(saved).toMatch(/First\s*\n\s*second/);
    expect(saved.match(/First/g)).toHaveLength(1);
    expect(saved.match(/second/g)).toHaveLength(1);
  });

  it("saves edits to tasks and table cells as Markdown", () => {
    const { codec, editor } = load("- [ ] Follow up\n\n| A | B |\n|---|---|\n| one | two |\n");
    editor.commands.setTextSelection(3);
    editor.commands.updateAttributes("taskItem", { checked: true });
    expect(codec.serialize(editor)).toContain("- [x] Follow up");
    expect(codec.serialize(editor)).toContain("| one | two |");
  });
});
