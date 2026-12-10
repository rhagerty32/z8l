import { extensionOf, MAX_ATTACHMENT_BYTES } from "../index/fileTypes.ts";
import { extractDocx } from "./docx.ts";
import { extractPdf } from "./pdf.ts";
import { extractPptx } from "./pptx.ts";
import { extractSheet } from "./sheet.ts";
import { extractText } from "./text.ts";
import type { Extracted } from "./types.ts";

export const EXTRACT_TIMEOUT_MS = 10_000;

/**
 * Text from one attachment (plan §5.3) under a 10 s limit and a 15 MB guard. Errors stay inside
 * this one file and come back as a status.
 */
export async function extractAttachment(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
  timeoutMs = EXTRACT_TIMEOUT_MS,
): Promise<Extracted> {
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) return { status: "too_large", text: "" };
  if (bytes.byteLength === 0) return { status: "empty", text: "" };
  const ext = extensionOf(filename);
  const mime = mimeType.toLowerCase();
  const signal = AbortSignal.timeout(timeoutMs);
  const work = (async (): Promise<Extracted> => {
    if (ext === "pdf" || mime === "application/pdf") return extractPdf(bytes, signal);
    if (ext === "docx") return extractDocx(bytes);
    if (["xlsx", "xlsm", "xls", "csv", "tsv"].includes(ext) || mime === "text/csv") return extractSheet(bytes, filename, mimeType);
    if (ext === "pptx") return extractPptx(bytes);
    if (ext === "html" || ext === "htm" || mime === "text/html") return extractText(bytes, true);
    if (["txt", "md", "markdown"].includes(ext) || mime === "text/plain") return extractText(bytes, false);
    return { status: "unsupported", text: "" };
  })();
  const timeout = new Promise<Extracted>((resolve) => {
    const timer = setTimeout(() => resolve({ status: "error", text: "" }), timeoutMs);
    (timer as { unref?: () => void }).unref?.();
  });
  try {
    return await Promise.race([work, timeout]);
  } catch {
    return { status: "error", text: "" };
  }
}
