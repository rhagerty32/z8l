/**
 * The parsed spreadsheet the viewer renders. Cells are stored sparsely per row, keyed by column,
 * with the display text already formatted (computed values, never formulas).
 */

export type SheetKind = "csv" | "tsv" | "xlsx" | "xls" | "xlsm";

export type SheetCell = {
  /** Display text. */
  t: string;
  /** Right-align numbers, dates and times. */
  n?: 1;
  /** Index into `SheetData.looks` when this cell has a fill, font, or alignment. */
  s?: number;
};

/** Visual style taken from the workbook. Colors are `#rrggbb`. */
export type CellLook = {
  b?: 1;
  i?: 1;
  /** Underline. */
  u?: 1;
  c?: string;
  f?: string;
  a?: "left" | "center" | "right";
  /** Font size in pixels when it differs from the default. */
  z?: number;
  /** The cell wraps text onto extra lines. */
  w?: 1;
};

/** A picture anchored to a cell. Offsets and size are pixels. `src` is a data URL. */
export type SheetImage = {
  r: number;
  c: number;
  x: number;
  y: number;
  w: number;
  h: number;
  src: string;
};

/** A merged block. `r` and `c` are the top-left cell. `rows` and `cols` include that cell. */
export type SheetMerge = { r: number; c: number; rows: number; cols: number };

/** Row index -> (column index -> cell). Row and column indexes are 0-based. */
export type SheetRows = Map<number, Map<number, SheetCell>>;

export type SheetData = {
  name: string;
  rows: SheetRows;
  /** Rows in the file, before the row cap. */
  totalRows: number;
  /** Rows kept for display (min(totalRows, cap)). */
  rowCount: number;
  /** Columns in the file, before the column cap. */
  totalCols: number;
  colCount: number;
  /** True for Excel files: the viewer shows column letters. */
  letters: boolean;
  /** Parallel to the file's cell style list. Missing entries have no extra look. */
  looks?: (CellLook | undefined)[];
  merges?: SheetMerge[];
  /** Excel column width in pixels, by column. Missing entries use the text width. */
  colPx?: number[];
  /** Row height in pixels. Missing when every row uses the viewer default. */
  rowPx?: number[];
  images?: SheetImage[];
};

export type Workbook = {
  kind: SheetKind;
  sheets: SheetData[];
};

export type SheetParseError = {
  code: "empty" | "corrupt" | "password" | "too-large";
  title: string;
  detail: string;
};

export type SheetParseResult = { ok: true; workbook: Workbook } | { ok: false; error: SheetParseError };

export const ERROR_COPY: Record<SheetParseError["code"], { title: string; detail: string }> = {
  empty: { title: "This spreadsheet is empty", detail: "There’s nothing in this file to show." },
  corrupt: { title: "Couldn’t read this spreadsheet", detail: "The file looks damaged or isn’t a spreadsheet. Download it to open it in another app." },
  password: { title: "This spreadsheet is password-protected", detail: "Download it and open it in Excel or Numbers to enter the password." },
  "too-large": { title: "This spreadsheet is too large to preview", detail: "Download it to open it in another app." },
};

export function parseError(code: SheetParseError["code"]): SheetParseResult {
  return { ok: false, error: { code, ...ERROR_COPY[code] } };
}

/** Limits that keep a huge export from freezing the viewer. */
export const MAX_FILE_BYTES = 60 * 1000 * 1000;
export const MAX_ROWS = 50_000;
export const MAX_COLS = 512;

export function setCell(rows: SheetRows, row: number, col: number, cell: SheetCell): void {
  let r = rows.get(row);
  if (!r) {
    r = new Map();
    rows.set(row, r);
  }
  r.set(col, cell);
}

export function getCell(sheet: SheetData, row: number, col: number): SheetCell | undefined {
  return sheet.rows.get(row)?.get(col);
}

/** Build a SheetData from sparse rows, applying row/column caps. */
export function finishSheet(
  name: string,
  rows: SheetRows,
  maxRow: number,
  maxCol: number,
  letters: boolean,
  caps = { rows: MAX_ROWS, cols: MAX_COLS },
): SheetData {
  const totalRows = maxRow + 1;
  const totalCols = maxCol + 1;
  const rowCount = Math.min(totalRows, caps.rows);
  const colCount = Math.min(totalCols, caps.cols);
  if (totalRows > rowCount || totalCols > colCount) {
    for (const key of Array.from(rows.keys())) {
      if (key >= rowCount) rows.delete(key);
      else if (totalCols > colCount) {
        const r = rows.get(key)!;
        for (const c of Array.from(r.keys())) if (c >= colCount) r.delete(c);
      }
    }
  }
  return { name, rows, totalRows, rowCount, totalCols, colCount, letters };
}

export function sheetHasCells(sheet: SheetData): boolean {
  for (const r of sheet.rows.values()) if (r.size) return true;
  return false;
}
