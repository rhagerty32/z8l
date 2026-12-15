import type { SheetData } from "./model.ts";

/** Pure helpers for the grid viewer: column widths, range selection, TSV export, find. */

export type CellPos = { row: number; col: number };
export type CellRange = { r1: number; c1: number; r2: number; c2: number };

export const ROW_HEIGHT = 26;
export const HEADER_HEIGHT = 26;
export const MIN_COL_WIDTH = 56;
export const MAX_COL_WIDTH = 360;
/** A width written in the file can be wider than a guessed column. */
export const FILE_COL_WIDTH = 960;

export function rowHeaderWidth(rowCount: number): number {
  const digits = String(Math.max(1, rowCount)).length;
  return Math.max(44, 16 + digits * 8);
}

export function normalizeRange(a: CellPos, b: CellPos): CellRange {
  return {
    r1: Math.min(a.row, b.row),
    c1: Math.min(a.col, b.col),
    r2: Math.max(a.row, b.row),
    c2: Math.max(a.col, b.col),
  };
}

export function inRange(range: CellRange | null, row: number, col: number): boolean {
  return !!range && row >= range.r1 && row <= range.r2 && col >= range.c1 && col <= range.c2;
}

function cellText(sheet: SheetData, row: number, col: number): string {
  return sheet.rows.get(row)?.get(col)?.t ?? "";
}

/** Approximate text width: monospace-ish 7.1px per char at 12.5px, CJK counted double. */
export function approxTextWidth(text: string): number {
  let units = 0;
  for (const ch of text) units += ch.charCodeAt(0) > 0x2e80 ? 2 : 1;
  return units * 7.1;
}

/** Column widths from a sample of rows (the first N and a stride through the rest). */
export function computeColumnWidths(sheet: SheetData, sampleRows = 400): number[] {
  const widths = new Array<number>(sheet.colCount).fill(MIN_COL_WIDTH);
  const fromFile = new Set<number>();
  for (let c = 0; c < sheet.colCount; c++) {
    const fileW = sheet.colPx?.[c];
    if (!fileW) continue;
    widths[c] = Math.min(FILE_COL_WIDTH, Math.max(14, fileW));
    fromFile.add(c);
  }
  const rowsToCheck = new Set<number>();
  const stride = Math.max(1, Math.floor(sheet.rowCount / sampleRows));
  for (let r = 0; r < sheet.rowCount; r += stride) rowsToCheck.add(r);
  for (let r = 0; r < Math.min(sheet.rowCount, 50); r++) rowsToCheck.add(r);
  for (const r of rowsToCheck) {
    const row = sheet.rows.get(r);
    if (!row) continue;
    for (const [c, cell] of row) {
      if (c >= sheet.colCount || fromFile.has(c)) continue;
      const firstLine = cell.t.length > 80 ? cell.t.slice(0, 80) : cell.t.split("\n")[0];
      const w = Math.ceil(approxTextWidth(firstLine)) + 26;
      if (w > widths[c]) widths[c] = Math.min(MAX_COL_WIDTH, w);
    }
  }
  return widths;
}

export function columnOffsets(widths: number[]): number[] {
  const offsets = new Array<number>(widths.length + 1);
  offsets[0] = 0;
  for (let i = 0; i < widths.length; i++) offsets[i + 1] = offsets[i] + widths[i];
  return offsets;
}

export function rowHeights(sheet: SheetData): number[] {
  const heights = new Array<number>(sheet.rowCount);
  for (let r = 0; r < sheet.rowCount; r++) heights[r] = sheet.rowPx?.[r] || ROW_HEIGHT;
  return heights;
}

export function rowOffsets(heights: number[]): number[] {
  const offsets = new Array<number>(heights.length + 1);
  offsets[0] = 0;
  for (let i = 0; i < heights.length; i++) offsets[i + 1] = offsets[i] + heights[i];
  return offsets;
}

function cellHasText(sheet: SheetData, row: number, col: number): boolean {
  return !!sheet.rows.get(row)?.get(col)?.t;
}

function blocksOverflow(sheet: SheetData, row: number, col: number): boolean {
  if (cellHasText(sheet, row, col)) return true;
  for (const merge of sheet.merges ?? []) {
    const inRow = row >= merge.r && row < merge.r + merge.rows;
    const inCol = col >= merge.c && col < merge.c + merge.cols;
    if (inRow && inCol) return true;
  }
  return false;
}

/**
 * Width a single-line cell may paint across. Excel draws that text over empty cells to the right
 * until it hits a value or a merged block.
 */
export function overflowWidth(sheet: SheetData, widths: number[], row: number, col: number): number {
  const own = widths[col] ?? 0;
  const cell = sheet.rows.get(row)?.get(col);
  if (!cell?.t || cell.n) return own;
  const look = cell.s != null ? sheet.looks?.[cell.s] : undefined;
  if (look?.w || look?.a === "right" || look?.a === "center") return own;
  for (const merge of sheet.merges ?? []) {
    if (merge.r === row && merge.c === col && (merge.rows > 1 || merge.cols > 1)) return own;
  }
  const size = look?.z ?? 13;
  const need = approxTextWidth(cell.t) * (size / 12.5) * (look?.b ? 1.08 : 1) + 18;
  let width = own;
  let next = col + 1;
  while (width < need && next < sheet.colCount && next < col + 8) {
    if (blocksOverflow(sheet, row, next)) break;
    width += widths[next] ?? 0;
    next++;
  }
  return width;
}

/** First column whose right edge is past `x`. */
export function columnAt(offsets: number[], x: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid + 1] <= x) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(lo, Math.max(0, offsets.length - 2));
}

function tsvField(text: string): string {
  return /[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The selected range as TSV (quoted like a spreadsheet does when cells contain tabs/newlines). */
export function rangeToTsv(sheet: SheetData, range: CellRange): string {
  const lines: string[] = [];
  for (let r = range.r1; r <= Math.min(range.r2, sheet.rowCount - 1); r++) {
    const cells: string[] = [];
    for (let c = range.c1; c <= Math.min(range.c2, sheet.colCount - 1); c++) cells.push(tsvField(cellText(sheet, r, c)));
    lines.push(cells.join("\t"));
  }
  return lines.join("\n");
}

export type FindHit = CellPos;

/** Case-insensitive substring search, row-major. */
export function findCells(sheet: SheetData, query: string, limit = 20_000): FindHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: FindHit[] = [];
  for (let r = 0; r < sheet.rowCount; r++) {
    const row = sheet.rows.get(r);
    if (!row) continue;
    const cols = Array.from(row.keys()).sort((a, b) => a - b);
    for (const c of cols) {
      if (c >= sheet.colCount) continue;
      if (row.get(c)!.t.toLowerCase().includes(q)) {
        hits.push({ row: r, col: c });
        if (hits.length >= limit) return hits;
      }
    }
  }
  return hits;
}

export function clampPos(sheet: SheetData, pos: CellPos): CellPos {
  return {
    row: Math.max(0, Math.min(sheet.rowCount - 1, pos.row)),
    col: Math.max(0, Math.min(sheet.colCount - 1, pos.col)),
  };
}

export function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}

/** "Showing first 50,000 of 212,345 rows · Download for full file" when capped. */
export function capNotice(sheet: SheetData): string | null {
  const rowsCapped = sheet.totalRows > sheet.rowCount;
  const colsCapped = sheet.totalCols > sheet.colCount;
  if (!rowsCapped && !colsCapped) return null;
  const parts: string[] = [];
  if (rowsCapped) parts.push(`first ${formatCount(sheet.rowCount)} of ${formatCount(sheet.totalRows)} rows`);
  if (colsCapped) parts.push(`first ${formatCount(sheet.colCount)} of ${formatCount(sheet.totalCols)} columns`);
  return `Showing ${parts.join(" and ")}. Download for full file.`;
}
