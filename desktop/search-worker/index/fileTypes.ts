/** Same extension groups as `src/fileSearch.ts` (`type:` / `has:` values). */
const EXT: Record<string, string[]> = {
  pdf: ["pdf"],
  image: ["jpg", "jpeg", "png", "gif", "heic", "heif", "webp", "tif", "tiff"],
  doc: ["doc", "docx", "pages", "odt", "rtf", "txt", "md", "gdoc"],
  sheet: ["xls", "xlsx", "csv", "numbers", "ods", "gsheet"],
};
const TYPE_OF_EXT = new Map<string, string>(Object.entries(EXT).flatMap(([type, exts]) => exts.map((ext) => [ext, type] as const)));

export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

export function fileTypeOf(filename: string, kind?: string): string | null {
  return TYPE_OF_EXT.get(extensionOf(filename)) ?? (kind === "image" ? "image" : null);
}

export function fileTypesField(files: { filename: string; kind?: string }[]): string {
  const types = new Set<string>();
  for (const file of files) {
    const type = fileTypeOf(file.filename, file.kind);
    if (type) types.add(type);
  }
  return types.size ? ` ${[...types].sort().join(" ")} ` : "";
}

/** Attachments whose text we extract (plan §5.3, tier 1). */
const EXTRACTABLE = new Set(["pdf", "docx", "xlsx", "xlsm", "xls", "csv", "tsv", "pptx", "txt", "md", "markdown", "html", "htm"]);
export const MAX_ATTACHMENT_BYTES = 15 * 1000 * 1000;

export function isExtractable(filename: string, mimeType?: string): boolean {
  const ext = extensionOf(filename);
  if (EXTRACTABLE.has(ext)) return true;
  const mime = (mimeType ?? "").toLowerCase();
  return mime === "application/pdf" || mime === "text/plain" || mime === "text/csv" || mime === "text/html";
}
