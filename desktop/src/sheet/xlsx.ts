import { SheetCorruptError } from "./bytes.ts";
import { finishSheet, setCell, type CellLook, type SheetData, type SheetImage, type SheetMerge, type SheetRows } from "./model.ts";
import { BUILTIN_FORMATS, formatNumber } from "./numfmt.ts";
import { decodeOoxmlEscapes, decodeXmlEntities, elements, parseCellRef, textRuns } from "./xml.ts";
import { ZipArchive } from "./zip.ts";

/** Read .xlsx/.xlsm (OOXML spreadsheets) into display-ready sheets. */

type Styles = { formats: (string | undefined)[]; looks: (CellLook | undefined)[]; date1904: boolean };

/** Excel's default indexed palette (0–63). */
const INDEXED = [
  "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF",
  "800000", "008000", "000080", "808000", "800080", "008080", "C0C0C0", "808080",
  "9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF",
  "000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF",
  "00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF", "FF99CC", "CC99FF", "FFCC99",
  "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696",
  "003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333",
];

const THEME_ORDER = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];

function resolvePath(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").filter(Boolean);
  for (const part of target.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return parts.join("/");
}

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

async function findWorkbookPath(zip: ZipArchive): Promise<string> {
  const rels = await zip.readText("_rels/.rels");
  if (rels) {
    for (const rel of elements(rels, "Relationship")) {
      if ((rel.attrs.Type ?? "").endsWith("/officeDocument") && rel.attrs.Target) return resolvePath("", rel.attrs.Target);
    }
  }
  if (zip.has("xl/workbook.xml")) return "xl/workbook.xml";
  for (const name of zip.entries.keys()) if (/workbook\.xml$/i.test(name)) return name;
  throw new SheetCorruptError("No workbook part");
}

function hexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
}

function applyTint(rrggbb: string, tint: number): string {
  if (!tint) return rrggbb;
  const channel = (hex: string) => parseInt(hex, 16) / 255;
  let r = channel(rrggbb.slice(0, 2));
  let g = channel(rrggbb.slice(2, 4));
  let b = channel(rrggbb.slice(4, 6));
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  if (s === 0) {
    const v = l * 255;
    return `${hexByte(v)}${hexByte(v)}${hexByte(v)}`;
  }
  const hue = (p: number, q: number, t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return `${hexByte(hue(p, q, h + 1 / 3) * 255)}${hexByte(hue(p, q, h) * 255)}${hexByte(hue(p, q, h - 1 / 3) * 255)}`;
}

function readTheme(xml: string): string[] {
  const scheme = Array.from(elements(xml, "clrScheme"))[0];
  if (!scheme) return [];
  const byName = new Map<string, string>();
  for (const name of THEME_ORDER) {
    const el = Array.from(elements(scheme.inner, name))[0];
    if (!el) continue;
    const srgb = Array.from(elements(el.inner, "srgbClr"))[0];
    const sys = Array.from(elements(el.inner, "sysClr"))[0];
    const hex = srgb?.attrs.val ?? sys?.attrs.lastClr;
    if (hex) byName.set(name, hex.slice(-6).toUpperCase());
  }
  return THEME_ORDER.map((name) => byName.get(name) ?? "000000");
}

function colorOf(el: { attrs: Record<string, string> } | undefined, theme: string[]): string | undefined {
  if (!el) return undefined;
  const rgb = el.attrs.rgb;
  if (rgb && rgb.length >= 6) return `#${rgb.slice(-6).toUpperCase()}`;
  const indexed = Number(el.attrs.indexed);
  if (Number.isFinite(indexed) && INDEXED[indexed]) return `#${INDEXED[indexed]}`;
  const themeIdx = Number(el.attrs.theme);
  if (Number.isFinite(themeIdx) && theme[themeIdx]) {
    const tint = Number(el.attrs.tint ?? 0);
    return `#${applyTint(theme[themeIdx], Number.isFinite(tint) ? tint : 0)}`;
  }
  return undefined;
}

function flagOn(xml: string, local: string): boolean {
  const el = Array.from(elements(xml, local))[0];
  if (!el) return false;
  const v = (el.attrs.val ?? "1").toLowerCase();
  return v !== "0" && v !== "false";
}

async function readStyles(zip: ZipArchive, stylesPath: string, theme: string[]): Promise<Pick<Styles, "formats" | "looks">> {
  const xml = await zip.readText(stylesPath);
  if (!xml) return { formats: [], looks: [] };
  const custom = new Map<number, string>();
  for (const fmt of elements(xml, "numFmt")) {
    const id = Number(fmt.attrs.numFmtId);
    if (Number.isFinite(id) && fmt.attrs.formatCode !== undefined) custom.set(id, fmt.attrs.formatCode);
  }
  const fontsBlock = Array.from(elements(xml, "fonts"))[0];
  const fonts = Array.from(elements(fontsBlock?.inner ?? "", "font")).map((font) => {
    const look: CellLook = {};
    if (flagOn(font.inner, "b")) look.b = 1;
    if (flagOn(font.inner, "i")) look.i = 1;
    if (flagOn(font.inner, "u")) look.u = 1;
    const size = Number(Array.from(elements(font.inner, "sz"))[0]?.attrs.val ?? 11);
    if (Number.isFinite(size) && size > 0 && size !== 11) look.z = Math.max(8, Math.round((size * 4) / 3));
    const color = colorOf(Array.from(elements(font.inner, "color"))[0], theme);
    if (color && color.toUpperCase() !== "#000000") look.c = color;
    return look;
  });
  const fillsBlock = Array.from(elements(xml, "fills"))[0];
  const fills = Array.from(elements(fillsBlock?.inner ?? "", "fill")).map((fill) => {
    const pattern = Array.from(elements(fill.inner, "patternFill"))[0];
    const kind = pattern?.attrs.patternType ?? "none";
    if (!pattern || kind !== "solid") return undefined;
    return colorOf(Array.from(elements(pattern.inner, "fgColor"))[0], theme);
  });
  const cellXfs = Array.from(elements(xml, "cellXfs"))[0];
  if (!cellXfs) return { formats: [], looks: [] };
  const formats: (string | undefined)[] = [];
  const looks: (CellLook | undefined)[] = [];
  let index = 0;
  for (const xf of elements(cellXfs.inner, "xf")) {
    const id = Number(xf.attrs.numFmtId ?? 0);
    formats.push(custom.get(id) ?? BUILTIN_FORMATS[id]);
    const fontId = Number(xf.attrs.fontId ?? 0);
    const fillId = Number(xf.attrs.fillId ?? 0);
    const alignEl = Array.from(elements(xf.inner, "alignment"))[0];
    const horizontal = alignEl?.attrs.horizontal;
    const look: CellLook = { ...(fonts[fontId] ?? {}) };
    const fill = fills[fillId];
    if (fill) look.f = fill;
    if (horizontal === "left" || horizontal === "center" || horizontal === "right") look.a = horizontal;
    const wrap = alignEl?.attrs.wrapText;
    if (wrap === "1" || wrap === "true") look.w = 1;
    looks[index] = look.b || look.i || look.u || look.c || look.f || look.a || look.z || look.w ? look : undefined;
    index++;
  }
  return { formats, looks };
}

async function readSharedStrings(zip: ZipArchive, path: string): Promise<string[]> {
  const xml = await zip.readText(path);
  if (!xml) return [];
  const out: string[] = [];
  for (const si of elements(xml, "si")) out.push(decodeOoxmlEscapes(textRuns(si.inner)));
  return out;
}

function parseMerges(xml: string): SheetMerge[] {
  const block = Array.from(elements(xml, "mergeCells"))[0];
  if (!block) return [];
  const out: SheetMerge[] = [];
  for (const item of elements(block.inner, "mergeCell")) {
    const [startRef, endRef] = (item.attrs.ref ?? "").split(":");
    if (!startRef || !endRef) continue;
    const start = parseCellRef(startRef);
    const end = parseCellRef(endRef);
    if (!start || !end) continue;
    const r = Math.min(start.row, end.row);
    const c = Math.min(start.col, end.col);
    const rows = Math.abs(end.row - start.row) + 1;
    const cols = Math.abs(end.col - start.col) + 1;
    if (rows === 1 && cols === 1) continue;
    out.push({ r, c, rows, cols });
  }
  return out;
}

function parseColPx(xml: string): Map<number, number> {
  const block = Array.from(elements(xml, "cols"))[0];
  const out = new Map<number, number>();
  if (!block) return out;
  for (const col of elements(block.inner, "col")) {
    const min = Number(col.attrs.min);
    const max = Number(col.attrs.max ?? col.attrs.min);
    const width = Number(col.attrs.width);
    if (!Number.isFinite(min) || min < 1 || !Number.isFinite(width) || width <= 0) continue;
    const px = Math.round(width * 7 + 5);
    const end = Number.isFinite(max) ? Math.min(max, min + 80) : min;
    for (let i = min; i <= end; i++) out.set(i - 1, px);
  }
  return out;
}

function emuPx(value: string | undefined): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n * 96) / 914400);
}

function mimeFromName(name: string): string | null {
  const ext = name.split(".").pop()?.toLowerCase();
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  if (ext === "bmp") return "image/bmp";
  return null;
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + step)));
  return `data:${mime};base64,${btoa(bin)}`;
}

function anchorChild(xml: string, name: string): string {
  return Array.from(elements(xml, name))[0]?.inner.trim() ?? "";
}

function readAnchor(anchor: { inner: string }, kind: "one" | "two"): { r: number; c: number; x: number; y: number; w: number; h: number } | null {
  const from = Array.from(elements(anchor.inner, "from"))[0];
  if (!from) return null;
  const c = Number(anchorChild(from.inner, "col"));
  const r = Number(anchorChild(from.inner, "row"));
  if (!Number.isFinite(c) || !Number.isFinite(r) || r < 0 || c < 0) return null;
  const x = emuPx(anchorChild(from.inner, "colOff"));
  const y = emuPx(anchorChild(from.inner, "rowOff"));
  if (kind === "one") {
    const ext = Array.from(elements(anchor.inner, "ext")).find((el) => el.attrs.cx);
    const w = emuPx(ext?.attrs.cx);
    const h = emuPx(ext?.attrs.cy);
    if (w < 1 || h < 1) return null;
    return { r, c, x, y, w, h };
  }
  const to = Array.from(elements(anchor.inner, "to"))[0];
  if (!to) return null;
  const c2 = Number(anchorChild(to.inner, "col"));
  const r2 = Number(anchorChild(to.inner, "row"));
  const x2 = emuPx(anchorChild(to.inner, "colOff"));
  const y2 = emuPx(anchorChild(to.inner, "rowOff"));
  const w = Math.max(8, (c2 - c) * 64 + x2 - x);
  const h = Math.max(8, (r2 - r) * 20 + y2 - y);
  if (w < 1 || h < 1) return null;
  return { r, c, x, y, w, h };
}

async function readPictures(zip: ZipArchive, sheetPath: string, sheetXml: string): Promise<SheetImage[]> {
  const drawing = Array.from(elements(sheetXml, "drawing"))[0];
  const rid = drawing?.attrs.id;
  if (!rid) return [];
  const relsPath = `${dirOf(sheetPath)}/_rels/${sheetPath.slice(dirOf(sheetPath).length + 1)}.rels`;
  const relsXml = (await zip.readText(relsPath)) ?? "";
  let drawingPath: string | null = null;
  for (const rel of elements(relsXml, "Relationship")) {
    if (rel.attrs.Id === rid && (rel.attrs.Type ?? "").endsWith("/drawing") && rel.attrs.Target) {
      drawingPath = resolvePath(dirOf(sheetPath), rel.attrs.Target);
    }
  }
  if (!drawingPath) return [];
  const drawingXml = await zip.readText(drawingPath);
  if (!drawingXml) return [];
  const drawingRels = `${dirOf(drawingPath)}/_rels/${drawingPath.slice(dirOf(drawingPath).length + 1)}.rels`;
  const media = new Map<string, string>();
  for (const rel of elements((await zip.readText(drawingRels)) ?? "", "Relationship")) {
    if (!(rel.attrs.Type ?? "").endsWith("/image") || !rel.attrs.Id || !rel.attrs.Target) continue;
    const mediaPath = resolvePath(dirOf(drawingPath), rel.attrs.Target);
    const mime = mimeFromName(mediaPath);
    if (!mime) continue;
    const bytes = await zip.read(mediaPath);
    if (!bytes || bytes.length > 2_000_000) continue;
    media.set(rel.attrs.Id, bytesToDataUrl(bytes, mime));
  }
  const images: SheetImage[] = [];
  const take = async (xml: string, kind: "one" | "two") => {
    for (const anchor of elements(drawingXml, xml)) {
      const box = readAnchor(anchor, kind);
      const embed = Array.from(elements(anchor.inner, "blip"))[0]?.attrs.embed;
      const src = embed ? media.get(embed) : undefined;
      if (!box || !src) continue;
      images.push({ ...box, src });
    }
  };
  await take("oneCellAnchor", "one");
  await take("twoCellAnchor", "two");
  return images;
}

function parseSheet(xml: string, styles: Styles, shared: string[], name: string): SheetData {
  const rows: SheetRows = new Map();
  const merges = parseMerges(xml);
  const colMap = parseColPx(xml);
  const rowHeights = new Map<number, number>();
  const format = Array.from(elements(xml, "sheetFormatPr"))[0];
  const defaultPt = Number(format?.attrs.defaultRowHeight);
  const fallbackRow = Number.isFinite(defaultPt) && defaultPt > 0 ? Math.max(12, Math.round((defaultPt * 4) / 3)) : 20;
  let maxRow = -1;
  let maxCol = -1;
  const note = (row: number, col: number) => {
    if (row > maxRow) maxRow = row;
    if (col > maxCol) maxCol = col;
  };
  for (const merge of merges) note(merge.r + merge.rows - 1, merge.c + merge.cols - 1);
  let cursorRow = -1;
  for (const rowEl of elements(xml, "row")) {
    const declared = Number(rowEl.attrs.r);
    cursorRow = Number.isFinite(declared) && declared > 0 ? declared - 1 : cursorRow + 1;
    const heightPt = Number(rowEl.attrs.ht);
    if (Number.isFinite(heightPt) && heightPt > 0) rowHeights.set(cursorRow, Math.max(12, Math.round((heightPt * 4) / 3)));
    let cursorCol = -1;
    for (const c of elements(rowEl.inner, "c")) {
      const ref = c.attrs.r ? parseCellRef(c.attrs.r) : null;
      const col = ref ? ref.col : cursorCol + 1;
      const row = ref ? ref.row : cursorRow;
      cursorCol = col;
      const type = c.attrs.t ?? "n";
      const styleIdx = Number(c.attrs.s ?? 0);
      const look = styles.looks[styleIdx];
      let text: string | null = null;
      let numeric = false;
      if (type === "inlineStr") {
        const is = Array.from(elements(c.inner, "is"))[0];
        text = is ? decodeOoxmlEscapes(textRuns(is.inner)) : "";
      } else {
        const v = Array.from(elements(c.inner, "v"))[0];
        const raw = v ? decodeXmlEntities(v.inner) : null;
        if (type === "s") {
          const idx = Number(raw);
          text = raw !== null && Number.isFinite(idx) ? (shared[idx] ?? "") : "";
        } else if (type === "str") {
          text = raw === null ? "" : decodeOoxmlEscapes(raw);
        } else if (type === "b") {
          text = raw === "1" ? "TRUE" : "FALSE";
        } else if (type === "e") {
          text = raw ?? "#VALUE!";
        } else if (type === "d") {
          // ISO date stored as text (strict OOXML)
          text = raw ?? "";
        } else {
          if (raw === null || raw === "") text = null;
          else {
            const num = Number(raw);
            if (Number.isFinite(num)) {
              text = formatNumber(num, styles.formats[styleIdx], { date1904: styles.date1904 });
              numeric = true;
            } else text = raw;
          }
        }
      }
      const filled = !!look?.f;
      if ((text === null || text === "") && !filled) continue;
      setCell(rows, row, col, { t: text ?? "", ...(numeric ? { n: 1 as const } : {}), ...(look ? { s: styleIdx } : {}) });
      if (text || filled) note(row, col);
    }
  }
  for (const [row, cols] of rows) {
    if (row <= maxRow && Math.max(...cols.keys(), -1) <= maxCol) continue;
    if (row > maxRow) rows.delete(row);
    else for (const col of Array.from(cols.keys())) if (col > maxCol) cols.delete(col);
  }
  const sheet = finishSheet(name, rows, maxRow, maxCol, true);
  if (styles.looks.some(Boolean)) sheet.looks = styles.looks;
  if (merges.length) sheet.merges = merges;
  if (colMap.size) {
    const colPx: number[] = [];
    for (let c = 0; c < sheet.colCount; c++) {
      const px = colMap.get(c);
      if (px) colPx[c] = px;
    }
    if (colPx.some((px) => px > 0)) sheet.colPx = colPx;
  }
  if (rowHeights.size && sheet.rowCount > 0) {
    const rowPx: number[] = [];
    for (let r = 0; r < sheet.rowCount; r++) rowPx[r] = rowHeights.get(r) ?? fallbackRow;
    sheet.rowPx = rowPx;
  }
  return sheet;
}

export async function parseXlsx(bytes: Uint8Array): Promise<SheetData[]> {
  const zip = new ZipArchive(bytes);
  const workbookPath = await findWorkbookPath(zip);
  const workbookXml = await zip.readText(workbookPath);
  if (!workbookXml) throw new SheetCorruptError("No workbook part");
  const relsPath = `${dirOf(workbookPath)}/_rels/${workbookPath.slice(dirOf(workbookPath).length + 1)}.rels`;
  const relsXml = (await zip.readText(relsPath)) ?? "";
  const relTargets = new Map<string, { target: string; type: string }>();
  for (const rel of elements(relsXml, "Relationship")) {
    if (rel.attrs.Id && rel.attrs.Target) relTargets.set(rel.attrs.Id, { target: rel.attrs.Target, type: rel.attrs.Type ?? "" });
  }
  const date1904 = /<(?:[\w.-]+:)?workbookPr\b[^>]*\bdate1904="(1|true)"/i.test(workbookXml);
  let stylesPath: string | null = null;
  let sharedPath: string | null = null;
  for (const { target, type } of relTargets.values()) {
    if (type.endsWith("/styles")) stylesPath = resolvePath(dirOf(workbookPath), target);
    if (type.endsWith("/sharedStrings")) sharedPath = resolvePath(dirOf(workbookPath), target);
  }
  let themePath: string | null = null;
  for (const { target, type } of relTargets.values()) {
    if (type.endsWith("/theme")) themePath = resolvePath(dirOf(workbookPath), target);
  }
  stylesPath ??= resolvePath(dirOf(workbookPath), "styles.xml");
  sharedPath ??= resolvePath(dirOf(workbookPath), "sharedStrings.xml");
  const themeXml = themePath ? await zip.readText(themePath) : null;
  const theme = themeXml ? readTheme(themeXml) : [];
  const read = await readStyles(zip, stylesPath, theme);
  const styles: Styles = { ...read, date1904 };
  const shared = await readSharedStrings(zip, sharedPath);

  const sheets: SheetData[] = [];
  let index = 0;
  for (const sheetEl of elements(workbookXml, "sheet")) {
    index++;
    const name = sheetEl.attrs.name ?? `Sheet${index}`;
    const rid = sheetEl.attrs.id;
    const rel = rid ? relTargets.get(rid) : undefined;
    if (rel && !rel.type.endsWith("/worksheet")) continue; // chart sheets, macros sheets
    const path = rel ? resolvePath(dirOf(workbookPath), rel.target) : resolvePath(dirOf(workbookPath), `worksheets/sheet${index}.xml`);
    const xml = await zip.readText(path);
    if (xml === null) {
      sheets.push(finishSheet(name, new Map(), -1, -1, true));
      continue;
    }
    const sheet = parseSheet(xml, styles, shared, name);
    try {
      const images = await readPictures(zip, path, xml);
      if (images.length) {
        let rows = sheet.rowCount;
        let cols = sheet.colCount;
        for (const image of images) {
          rows = Math.max(rows, image.r + 1);
          cols = Math.max(cols, image.c + 1);
        }
        sheet.rowCount = rows;
        sheet.colCount = cols;
        sheet.totalRows = Math.max(sheet.totalRows, rows);
        sheet.totalCols = Math.max(sheet.totalCols, cols);
        if (sheet.rowPx) while (sheet.rowPx.length < rows) sheet.rowPx.push(sheet.rowPx[sheet.rowPx.length - 1] ?? 20);
        sheet.images = images;
      }
    } catch {
      // A broken drawing leaves the cells in place.
    }
    sheets.push(sheet);
  }
  if (!sheets.length) throw new SheetCorruptError("No sheets");
  return sheets;
}
