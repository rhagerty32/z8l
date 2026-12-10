import { parseSpreadsheet } from "../../src/sheet/parse.ts";
import type { Extracted } from "./types.ts";

const MAX_ROWS = 2_000;

/** Per sheet: the header row, then up to 2,000 rows as `header: value` lines (plan §5.3). */
export async function extractSheet(bytes: Uint8Array, filename: string, mime: string): Promise<Extracted> {
  const result = await parseSpreadsheet(bytes, filename, mime);
  if (!result.ok) {
    const code = result.error.code;
    return { status: code === "too-large" ? "too_large" : code === "empty" ? "empty" : code, text: "" };
  }
  const out: string[] = [];
  for (const sheet of result.workbook.sheets) {
    const rowIndexes = [...sheet.rows.keys()].sort((a, b) => a - b);
    if (rowIndexes.length === 0) continue;
    out.push(`Sheet: ${sheet.name}`);
    const headerRow = sheet.rows.get(rowIndexes[0]!) ?? new Map();
    const headers = new Map<number, string>();
    for (const [col, cell] of headerRow) headers.set(col, cell.t.trim());
    out.push([...headers.values()].filter(Boolean).join(" | "));
    for (const index of rowIndexes.slice(1, MAX_ROWS + 1)) {
      const row = sheet.rows.get(index);
      if (!row) continue;
      const parts: string[] = [];
      for (const col of [...row.keys()].sort((a, b) => a - b)) {
        const value = row.get(col)?.t.trim();
        if (!value) continue;
        const name = headers.get(col);
        parts.push(name ? `${name}: ${value}` : value);
      }
      if (parts.length) out.push(parts.join("; "));
    }
  }
  const text = out.join("\n");
  return { status: text.trim() ? "ok" : "empty", text };
}
