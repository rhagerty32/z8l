/** A Word document, ready to render. Formatting is the subset a preview needs: headings, runs, lists, tables, links, images. */

export type DocxText = {
  type: "text";
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  href?: string;
};

export type DocxImage = { type: "image"; src: string };

export type DocxInline = DocxText | DocxImage;

export type DocxParagraph = {
  kind: "p";
  /** 0 is body text. 1–6 are headings. */
  level: number;
  align?: "center" | "right" | "justify";
  list?: { kind: "bullet" | "number"; level: number };
  inlines: DocxInline[];
};

export type DocxTable = { kind: "table"; rows: DocxCell[][] };

export type DocxCell = { blocks: DocxBlock[] };

export type DocxBlock = DocxParagraph | DocxTable;

export type DocxDocument = {
  blocks: DocxBlock[];
  /** True when the preview stopped early so a huge file can't stall the viewer. */
  truncated: boolean;
};

export type DocxParseError = {
  code: "empty" | "corrupt" | "password" | "too-large";
  title: string;
  detail: string;
};

export type DocxParseResult = { ok: true; doc: DocxDocument } | { ok: false; error: DocxParseError };

const ERROR_COPY: Record<DocxParseError["code"], { title: string; detail: string }> = {
  empty: { title: "This document is empty", detail: "There’s nothing in this file to show." },
  corrupt: {
    title: "Couldn’t read this document",
    detail: "The file looks damaged or isn’t a Word document. Download it to open it in another app.",
  },
  password: {
    title: "This document is password-protected",
    detail: "Download it and open it in Word to enter the password.",
  },
  "too-large": { title: "This document is too large to preview", detail: "Download it to open it in another app." },
};

export function docxError(code: DocxParseError["code"]): DocxParseResult {
  return { ok: false, error: { code, ...ERROR_COPY[code] } };
}

/** Keep a huge document from freezing the viewer. */
export const MAX_DOCX_BYTES = 40 * 1000 * 1000;
export const MAX_DOCX_CHARS = 400_000;
export const MAX_DOCX_BLOCKS = 8_000;
