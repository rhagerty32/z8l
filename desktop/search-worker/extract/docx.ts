import { parseDocx } from "../../src/docx/parse.ts";
import type { DocxBlock } from "../../src/docx/model.ts";
import type { Extracted } from "./types.ts";

/** Flatten parsed Word blocks to text: paragraphs on their own lines, table cells tab-separated. */
export function docxBlocksToText(blocks: DocxBlock[]): string {
  const lines: string[] = [];
  const walk = (list: DocxBlock[]) => {
    for (const block of list) {
      if (block.kind === "p") {
        const text = block.inlines.map((inline) => (inline.type === "text" ? inline.text : "")).join("");
        if (text.trim()) lines.push(text);
        continue;
      }
      for (const row of block.rows) {
        const cells = row.map((cell) => {
          const inner: string[] = [];
          const save = lines.length;
          walk(cell.blocks);
          inner.push(...lines.splice(save));
          return inner.join(" ");
        });
        if (cells.some((cell) => cell.trim())) lines.push(cells.join("\t"));
      }
    }
  };
  walk(blocks);
  return lines.join("\n");
}

export async function extractDocx(bytes: Uint8Array): Promise<Extracted> {
  const result = await parseDocx(bytes);
  if (!result.ok) {
    const code = result.error.code;
    return { status: code === "too-large" ? "too_large" : code === "empty" ? "empty" : code, text: "" };
  }
  const text = docxBlocksToText(result.doc.blocks);
  return { status: text.trim() ? "ok" : "empty", text };
}
