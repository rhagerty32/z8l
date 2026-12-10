import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Extracted } from "./types.ts";

const MAX_PAGES = 300;
const MAX_CHARS = 2_000_000;

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let pdfjs: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  pdfjs ??= import("pdfjs-dist/legacy/build/pdf.mjs") as Promise<PdfJs>;
  return pdfjs;
}

function standardFontDataUrl(): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require.resolve("pdfjs-dist/package.json");
    return `${pathToFileURL(path.join(path.dirname(pkg), "standard_fonts")).href}/`;
  } catch {
    return undefined;
  }
}

/** pdf.js text layer, page by page. Scanned PDFs with no text come back `empty` (no OCR). */
export async function extractPdf(bytes: Uint8Array, signal?: AbortSignal): Promise<Extracted> {
  const lib = await loadPdfJs();
  const task = lib.getDocument({
    data: new Uint8Array(bytes),
    verbosity: 0,
    standardFontDataUrl: standardFontDataUrl(),
    useSystemFonts: false,
    disableFontFace: true,
  });
  const out: string[] = [];
  let chars = 0;
  try {
    const doc = await task.promise;
    const pages = Math.min(doc.numPages, MAX_PAGES);
    for (let n = 1; n <= pages; n++) {
      if (signal?.aborted) throw new Error("timeout");
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join("");
      out.push(text);
      chars += text.length;
      page.cleanup();
      if (chars >= MAX_CHARS) break;
    }
    await task.destroy();
  } catch (error) {
    await task.destroy().catch(() => {});
    const name = error instanceof Error ? error.name : "";
    if (name === "PasswordException") return { status: "password", text: "" };
    if (error instanceof Error && error.message === "timeout") return { status: "error", text: "" };
    return { status: "corrupt", text: "" };
  }
  const text = out.join("\n");
  return { status: text.trim() ? "ok" : "empty", text };
}
