import { finishSheet, setCell, type SheetRows } from "./model.ts";

/**
 * Delimited-text parsing: quoted fields, doubled quotes, embedded newlines and delimiters,
 * CRLF/LF/CR line ends. Values are kept as written (no number or date reinterpretation).
 */

export type CsvParseOptions = {
  delimiter?: string;
  maxRows?: number;
};

const CANDIDATES = [",", ";", "\t", "|"];

/** Guess the delimiter from the first lines, ignoring characters inside quotes. */
export function detectDelimiter(text: string, fallback = ","): string {
  const sample = text.length > 64_000 ? text.slice(0, 64_000) : text;
  const lines: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < sample.length && lines.length < 20; i++) {
    const ch = sample[i];
    if (ch === '"') inQuotes = !inQuotes;
    if (!inQuotes && (ch === "\n" || ch === "\r")) {
      if (cur.trim()) lines.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim() && lines.length < 20) lines.push(cur);
  if (!lines.length) return fallback;

  let best = fallback;
  let bestScore = 0;
  for (const d of CANDIDATES) {
    const counts = lines.map((line) => countOutsideQuotes(line, d));
    const nonZero = counts.filter((c) => c > 0);
    if (!nonZero.length) continue;
    // Prefer a delimiter that appears the same number of times on every line.
    const consistent = nonZero.every((c) => c === nonZero[0]);
    const score = (consistent ? 1000 : 0) + nonZero.length * 10 + Math.min(nonZero[0], 50) + (d === fallback ? 1 : 0);
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

function countOutsideQuotes(line: string, d: string): number {
  let n = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch === d) n++;
  }
  return n;
}

export type CsvTable = {
  rows: SheetRows;
  maxRow: number;
  maxCol: number;
  delimiter: string;
};

export function parseCsv(text: string, options: CsvParseOptions = {}): CsvTable {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  // Excel writes "sep=;" as the first line to force a delimiter.
  let forced: string | null = null;
  const sep = /^sep=(.)\r?\n/i.exec(text);
  if (sep) {
    forced = sep[1];
    text = text.slice(sep[0].length);
  }
  const delimiter = options.delimiter ?? forced ?? detectDelimiter(text);
  const maxRows = options.maxRows ?? Infinity;
  const rows: SheetRows = new Map();
  let row = 0;
  let col = 0;
  let maxRow = -1;
  let maxCol = -1;
  let field = "";
  let quoted = false;
  let fieldWasQuoted = false;
  let i = 0;
  const n = text.length;

  const endField = () => {
    if (row < maxRows && (field !== "" || fieldWasQuoted)) {
      setCell(rows, row, col, { t: field });
      if (col > maxCol) maxCol = col;
      if (row > maxRow) maxRow = row;
    }
    field = "";
    fieldWasQuoted = false;
    col++;
  };
  const endRow = () => {
    endField();
    row++;
    col = 0;
  };

  while (i < n) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") {
      quoted = true;
      fieldWasQuoted = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      endField();
      i++;
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      endRow();
      if (ch === "\r" && text[i + 1] === "\n") i++;
      i++;
      if (row >= maxRows && maxRows !== Infinity) break;
      continue;
    }
    field += ch;
    i++;
  }
  // Last field/row when the file doesn't end with a newline, or a trailing delimiter.
  if (field !== "" || fieldWasQuoted || col > 0) endRow();

  // Drop trailing fully empty rows (a final newline shouldn't add a blank row).
  while (maxRow >= 0 && !rows.get(maxRow)?.size) {
    rows.delete(maxRow);
    maxRow--;
  }
  return { rows, maxRow, maxCol, delimiter };
}

export function csvToSheet(text: string, name: string, options: CsvParseOptions = {}) {
  const table = parseCsv(text, options);
  return finishSheet(name, table.rows, table.maxRow, table.maxCol, false);
}
