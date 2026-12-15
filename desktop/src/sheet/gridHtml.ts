import { getCell, type CellLook, type SheetData, type SheetMerge } from "./model.ts";

export const INLINE_SHEET_ROWS = 120;
export const INLINE_SHEET_COLS = 24;

function coveredCells(merges: SheetMerge[] | undefined, rowCount: number, colCount: number): Set<string> {
  const covered = new Set<string>();
  for (const merge of merges ?? []) {
    for (let r = merge.r; r < Math.min(rowCount, merge.r + merge.rows); r++) {
      for (let c = merge.c; c < Math.min(colCount, merge.c + merge.cols); c++) {
        if (r === merge.r && c === merge.c) continue;
        covered.add(`${r}:${c}`);
      }
    }
  }
  return covered;
}

function lookAttr(look: CellLook | undefined): string {
  if (!look) return "";
  const css: string[] = [];
  if (look.f) css.push(`background:${look.f}`);
  if (look.c) css.push(`color:${look.c}`);
  if (look.b) css.push("font-weight:700");
  if (look.i) css.push("font-style:italic");
  if (look.u) css.push("text-decoration:underline");
  if (look.z) css.push(`font-size:${look.z}px`);
  if (look.a) css.push(`text-align:${look.a}`);
  return css.length ? ` style="${css.join(";")}"` : "";
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Excel-style column letters: 0 → A, 25 → Z, 26 → AA. */
export function columnLabel(index: number): string {
  let n = index + 1;
  let label = "";
  while (n > 0) {
    n -= 1;
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26);
  }
  return label;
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
  const covered = coveredCells(sheet.merges, rowCount, colCount);
  const origins = new Map<string, SheetMerge>();
  for (const merge of sheet.merges ?? []) origins.set(`${merge.r}:${merge.c}`, merge);
  const letters = [`<th class="z8l-grid-corner"></th>`];
  for (let c = 0; c < colCount; c++) letters.push(`<th class="z8l-grid-col">${columnLabel(c)}</th>`);
  const rows: string[] = [`<thead><tr class="z8l-grid-cols">${letters.join("")}</tr></thead><tbody>`];
  for (let r = 0; r < rowCount; r++) {
    const cells: string[] = [`<th class="z8l-grid-row">${r + 1}</th>`];
    for (let c = 0; c < colCount; c++) {
      if (covered.has(`${r}:${c}`)) continue;
      const cell = getCell(sheet, r, c);
      const merge = origins.get(`${r}:${c}`);
      const span = merge
        ? `${merge.cols > 1 ? ` colspan="${merge.cols}"` : ""}${merge.rows > 1 ? ` rowspan="${merge.rows}"` : ""}`
        : "";
      const align = cell?.n ? "is-num" : "";
      const look = cell?.s != null ? sheet.looks?.[cell.s] : undefined;
      const style = lookAttr(look);
      const cls = align ? ` class="${align}"` : "";
      cells.push(`<td${cls}${span}${style}>${escapeHtml(cell?.t ?? "")}</td>`);
    }
    rows.push(`<tr>${cells.join("")}</tr>`);
  }
  rows.push("</tbody>");
  return {
    html: `<table class="z8l-grid">${rows.join("")}</table>`,
    truncated,
    rowCount,
    colCount,
  };
}
