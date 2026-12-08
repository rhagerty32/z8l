import { SheetCorruptError } from "./bytes.ts";
import { finishSheet, setCell, type SheetData, type SheetRows } from "./model.ts";
import { BUILTIN_FORMATS, formatNumber } from "./numfmt.ts";
import { decodeOoxmlEscapes, decodeXmlEntities, elements, parseCellRef, textRuns } from "./xml.ts";
import { ZipArchive } from "./zip.ts";

/** Read .xlsx/.xlsm (OOXML spreadsheets) into display-ready sheets. */

type Styles = { formats: (string | undefined)[]; date1904: boolean };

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

async function readStyles(zip: ZipArchive, stylesPath: string): Promise<(string | undefined)[]> {
  const xml = await zip.readText(stylesPath);
  if (!xml) return [];
  const custom = new Map<number, string>();
  for (const fmt of elements(xml, "numFmt")) {
    const id = Number(fmt.attrs.numFmtId);
    if (Number.isFinite(id) && fmt.attrs.formatCode !== undefined) custom.set(id, fmt.attrs.formatCode);
  }
  const cellXfs = Array.from(elements(xml, "cellXfs"))[0];
  if (!cellXfs) return [];
  const out: (string | undefined)[] = [];
  for (const xf of elements(cellXfs.inner, "xf")) {
    const id = Number(xf.attrs.numFmtId ?? 0);
    out.push(custom.get(id) ?? BUILTIN_FORMATS[id]);
  }
  return out;
}

async function readSharedStrings(zip: ZipArchive, path: string): Promise<string[]> {
  const xml = await zip.readText(path);
  if (!xml) return [];
  const out: string[] = [];
  for (const si of elements(xml, "si")) out.push(decodeOoxmlEscapes(textRuns(si.inner)));
  return out;
}

function parseSheet(xml: string, styles: Styles, shared: string[], name: string): SheetData {
  const rows: SheetRows = new Map();
  let maxRow = -1;
  let maxCol = -1;
  let cursorRow = -1;
  for (const rowEl of elements(xml, "row")) {
    const declared = Number(rowEl.attrs.r);
    cursorRow = Number.isFinite(declared) && declared > 0 ? declared - 1 : cursorRow + 1;
    let cursorCol = -1;
    for (const c of elements(rowEl.inner, "c")) {
      const ref = c.attrs.r ? parseCellRef(c.attrs.r) : null;
      const col = ref ? ref.col : cursorCol + 1;
      const row = ref ? ref.row : cursorRow;
      cursorCol = col;
      const type = c.attrs.t ?? "n";
      const styleIdx = Number(c.attrs.s ?? 0);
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
      // Styled but empty cells don't extend the used range.
      if (text === null || text === "") continue;
      setCell(rows, row, col, numeric ? { t: text, n: 1 } : { t: text });
      if (row > maxRow) maxRow = row;
      if (col > maxCol) maxCol = col;
    }
  }
  return finishSheet(name, rows, maxRow, maxCol, true);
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
  stylesPath ??= resolvePath(dirOf(workbookPath), "styles.xml");
  sharedPath ??= resolvePath(dirOf(workbookPath), "sharedStrings.xml");
  const styles: Styles = { formats: await readStyles(zip, stylesPath), date1904 };
  const shared = await readSharedStrings(zip, sharedPath);

  const sheets: SheetData[] = [];
  let index = 0;
  for (const sheet of elements(workbookXml, "sheet")) {
    index++;
    const name = sheet.attrs.name ?? `Sheet${index}`;
    const rid = sheet.attrs.id;
    const rel = rid ? relTargets.get(rid) : undefined;
    if (rel && !rel.type.endsWith("/worksheet")) continue; // chart sheets, macros sheets
    const path = rel ? resolvePath(dirOf(workbookPath), rel.target) : resolvePath(dirOf(workbookPath), `worksheets/sheet${index}.xml`);
    const xml = await zip.readText(path);
    if (xml === null) {
      sheets.push(finishSheet(name, new Map(), -1, -1, true));
      continue;
    }
    sheets.push(parseSheet(xml, styles, shared, name));
  }
  if (!sheets.length) throw new SheetCorruptError("No sheets");
  return sheets;
}
