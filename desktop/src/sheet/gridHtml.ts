import { getCell, type SheetData } from "./model.ts";

export const INLINE_SHEET_ROWS = 120;
export const INLINE_SHEET_COLS = 24;

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Same markup as a data table in a message body (`table.z8l-grid`). */
export function sheetToGridHtml(
  sheet: SheetData,
  caps: { maxRows?: number; maxCols?: number } = {},
): { html: string; truncated: boolean; rowCount: number; colCount: number } {
  const maxRows = Math.max(1, caps.maxRows ?? INLINE_SHEET_ROWS);
  const maxCols = Math.max(1, caps.maxCols ?? INLINE_SHEET_COLS);
  const rowCount = Math.min(Math.max(sheet.rowCount, 1), maxRows);
  const colCount = Math.min(Math.max(sheet.colCount, 1), maxCols);
  const truncated = sheet.rowCount > rowCount || sheet.colCount > colCount;
  const rows: string[] = [];
  for (let r = 0; r < rowCount; r++) {
    const cells: string[] = [];
    for (let c = 0; c < colCount; c++) {
      const cell = getCell(sheet, r, c);
      const tag = r === 0 ? "th" : "td";
      const align = cell?.n ? ' class="is-num"' : "";
      cells.push(`<${tag}${align}>${escapeHtml(cell?.t ?? "")}</${tag}>`);
    }
    const head = r === 0 ? ' class="z8l-grid-head"' : "";
    rows.push(`<tr${head}>${cells.join("")}</tr>`);
  }
  return {
    html: `<table class="z8l-grid">${rows.join("")}</table>`,
    truncated,
    rowCount,
    colCount,
  };
}
