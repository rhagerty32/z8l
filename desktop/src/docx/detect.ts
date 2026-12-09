/** Which attachments are Word documents (.docx). Extension wins, then MIME type. */

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

export function isDocxAttachment(filename: string, mime: string | null | undefined): boolean {
  const ext = extensionOf(filename);
  if (ext === "docx") return true;
  // A known other extension (notes.docx.pdf) keeps its own preview.
  if (ext) return false;
  const m = (mime ?? "").split(";")[0].trim().toLowerCase();
  return m === DOCX_MIME;
}
