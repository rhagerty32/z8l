import type { SheetKind } from "./model.ts";

/** Which spreadsheet kind an attachment is, by extension first, then MIME type. Null when it isn't one. */

const EXT_KIND: Record<string, SheetKind> = {
  csv: "csv",
  tsv: "tsv",
  tab: "tsv",
  xlsx: "xlsx",
  xlsm: "xlsm",
  xls: "xls",
};

const MIME_KIND: Record<string, SheetKind> = {
  "text/csv": "csv",
  "application/csv": "csv",
  "text/comma-separated-values": "csv",
  "text/tab-separated-values": "tsv",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-excel.sheet.macroenabled.12": "xlsm",
  "application/vnd.ms-excel": "xls",
  "application/msexcel": "xls",
  "application/x-msexcel": "xls",
};

export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

export function sheetKind(filename: string, mime: string | null | undefined): SheetKind | null {
  const ext = extensionOf(filename);
  if (EXT_KIND[ext]) return EXT_KIND[ext];
  // A known non-sheet extension (report.csv.pdf) stays with its own preview.
  if (ext && ext !== "txt") return null;
  const m = (mime ?? "").split(";")[0].trim().toLowerCase();
  return MIME_KIND[m] ?? null;
}

export function isSheetAttachment(filename: string, mime: string | null | undefined): boolean {
  return sheetKind(filename, mime) !== null;
}
