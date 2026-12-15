import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { parseCsv, detectDelimiter } from "./sheet/csv.ts";
import { decodeDelimitedBytes } from "./sheet/encoding.ts";
import { sheetKind } from "./sheet/detect.ts";
import { parseSpreadsheet } from "./sheet/parse.ts";
import { formatNumber } from "./sheet/numfmt.ts";
import { capNotice, computeColumnWidths, findCells, normalizeRange, overflowWidth, rangeToTsv } from "./sheet/gridModel.ts";
import { columnLetters } from "./sheet/xml.ts";
import type { SheetData } from "./sheet/model.ts";

const enc = new TextEncoder();

function table(text: string, delimiter?: string): string[][] {
  const t = parseCsv(text, delimiter ? { delimiter } : {});
  const out: string[][] = [];
  for (let r = 0; r <= t.maxRow; r++) {
    const row: string[] = [];
    for (let c = 0; c <= t.maxCol; c++) row.push(t.rows.get(r)?.get(c)?.t ?? "");
    out.push(row);
  }
  return out;
}

function sheetRows(sheet: SheetData): string[][] {
  const out: string[][] = [];
  for (let r = 0; r < sheet.rowCount; r++) {
    const row: string[] = [];
    for (let c = 0; c < sheet.colCount; c++) row.push(sheet.rows.get(r)?.get(c)?.t ?? "");
    out.push(row);
  }
  return out;
}

// ---------- CSV edge cases ----------

test("csv: quoted fields keep delimiters, doubled quotes and embedded newlines", () => {
  const text = 'name,note,amount\r\n"Smith, John","Line one\nLine two",12\r\n"Quote ""inside""",ok,7\r\n';
  assert.deepEqual(table(text), [
    ["name", "note", "amount"],
    ["Smith, John", "Line one\nLine two", "12"],
    ['Quote "inside"', "ok", "7"],
  ]);
});

test("csv: CRLF, LF and CR line endings, no blank row for a trailing newline", () => {
  assert.deepEqual(table("a,b\n1,2\n"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(table("a,b\r\n1,2\r\n"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(table("a,b\r1,2"), [["a", "b"], ["1", "2"]]);
});

test("csv: blank lines in the middle are kept so row numbers match the file", () => {
  assert.deepEqual(table("a\n\nb\n"), [["a"], [""], ["b"]]);
});

test("csv: empty quoted field is a value, trailing delimiter adds a column", () => {
  assert.deepEqual(table('a,"",c\n"",,x'), [["a", "", "c"], ["", "", "x"]]);
});

test("csv: delimiter detection for semicolons, tabs and pipes", () => {
  assert.equal(detectDelimiter("a;b;c\n1;2;3\n"), ";");
  assert.equal(detectDelimiter("a\tb\tc\n1\t2\t3\n"), "\t");
  assert.equal(detectDelimiter("a|b\n1|2\n"), "|");
  assert.equal(detectDelimiter('"a,b";c\n"d,e";f\n'), ";");
  assert.equal(detectDelimiter("a,b\n1,2\n"), ",");
});

test("csv: Excel's sep= line forces the delimiter and is not shown", () => {
  assert.deepEqual(table("sep=;\na;b\n1;2\n"), [["a", "b"], ["1", "2"]]);
});

test("csv: BOM, UTF-16 and Windows-1252 encodings", () => {
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode("id,city\n1,Zürich\n")]);
  assert.equal(decodeDelimitedBytes(bom).text, "id,city\n1,Zürich\n");
  const utf16 = new Uint8Array([0xff, 0xfe, ...Buffer.from("id\tname\n1\tZoë\n", "utf16le")]);
  assert.equal(decodeDelimitedBytes(utf16).encoding, "utf-16le");
  assert.equal(decodeDelimitedBytes(utf16).text, "id\tname\n1\tZoë\n");
  const win = Uint8Array.from([0x69, 0x64, 0x2c, 0x6e, 0x61, 0x6d, 0x65, 0x0d, 0x0a, 0x31, 0x2c, 0x43, 0x61, 0x66, 0xe9, 0x20, 0x96, 0x20, 0x80, 0x35, 0x0d, 0x0a]);
  const decoded = decodeDelimitedBytes(win);
  assert.equal(decoded.encoding, "windows-1252");
  assert.equal(decoded.text, "id,name\r\n1,Café – €5\r\n");
});

test("csv: Windows-1252 file parses end to end", async () => {
  const win = Uint8Array.from([0x69, 0x64, 0x2c, 0x6e, 0x61, 0x6d, 0x65, 0x0a, 0x31, 0x2c, 0x43, 0x61, 0x66, 0xe9, 0x0a]);
  const r = await parseSpreadsheet(win, "export.csv");
  assert.ok(r.ok);
  assert.deepEqual(sheetRows(r.workbook.sheets[0]), [["id", "name"], ["1", "Café"]]);
  assert.equal(r.workbook.sheets[0].letters, false);
});

// ---------- detection ----------

test("detect: spreadsheet kinds by extension or MIME type", () => {
  assert.equal(sheetKind("a.csv", null), "csv");
  assert.equal(sheetKind("a.TSV", null), "tsv");
  assert.equal(sheetKind("vulns (4).xlsx", null), "xlsx");
  assert.equal(sheetKind("macro.xlsm", null), "xlsm");
  assert.equal(sheetKind("legacy.xls", null), "xls");
  assert.equal(sheetKind("blob", "text/csv"), "csv");
  assert.equal(sheetKind("blob", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), "xlsx");
  assert.equal(sheetKind("blob", "application/vnd.ms-excel"), "xls");
  assert.equal(sheetKind("report.csv.pdf", "application/pdf"), null);
  assert.equal(sheetKind("notes.txt", "text/plain"), null);
});

// ---------- number formats ----------

test("formats: numbers, percent, currency and dates", () => {
  assert.equal(formatNumber(1234.5678, "#,##0.00"), "1,234.57");
  assert.equal(formatNumber(-1234.5, "#,##0.00;(#,##0.00)"), "(1,234.50)");
  assert.equal(formatNumber(-1234.5, "$#,##0.00"), "-$1,234.50");
  assert.equal(formatNumber(0.0756, "0.00%"), "7.56%");
  assert.equal(formatNumber(46085.54513888889, "yyyy-mm-dd"), "2026-03-04");
  assert.equal(formatNumber(46085.54513888889, "m/d/yy h:mm"), "3/4/26 13:05");
  assert.equal(formatNumber(46085.54513888889, "h:mm AM/PM"), "1:05 PM");
  assert.equal(formatNumber(46085, "d-mmm-yy"), "4-Mar-26");
  assert.equal(formatNumber(0.1 + 0.2, "General"), "0.3");
  assert.equal(formatNumber(1e-7, "General"), "0.0000001");
});

test("column letters", () => {
  assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(columnLetters), ["A", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
});

// ---------- xlsx fixtures built in-test ----------

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** Build a zip (deflate) from name -> text. */
function zipOf(files: Record<string, string | Uint8Array>): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const raw = typeof text === "string" ? enc.encode(text) : text;
    const comp = new Uint8Array(deflateRawSync(raw));
    const crc = crc32(raw);
    const local = new Uint8Array(30 + nameBytes.length + comp.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, comp.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(comp, 30 + nameBytes.length);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, comp.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, locals.length, true);
  ev.setUint16(10, locals.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const total = offset + cdSize + 22;
  const out = new Uint8Array(total);
  let p = 0;
  for (const l of locals) { out.set(l, p); p += l.length; }
  for (const c of centrals) { out.set(c, p); p += c.length; }
  out.set(eocd, p);
  return out;
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const RNS = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function workbookFiles(options: { rows?: number; sheets?: string[]; formula?: boolean } = {}): Record<string, string> {
  const sheets = options.sheets ?? ["One"];
  const files: Record<string, string> = {};
  files["[Content_Types].xml"] = `<?xml version="1.0"?><Types/>`;
  files["_rels/.rels"] = `<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  files["xl/workbook.xml"] = `<workbook ${NS} ${RNS}><workbookPr date1904="false"/><sheets>${sheets
    .map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join("")}</sheets></workbook>`;
  files["xl/_rels/workbook.xml.rels"] = `<Relationships>${sheets
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join("")}<Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdSS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;
  files["xl/styles.xml"] = `<styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="164" formatCode="$#,##0.00"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="14"/></cellXfs></styleSheet>`;
  files["xl/sharedStrings.xml"] = `<sst ${NS}><si><t>Severity</t></si><si><r><t>Crit</t></r><r><t>ical</t></r></si><si><t xml:space="preserve">A &amp; B &#8211; C</t></si></sst>`;
  sheets.forEach((n, i) => {
    const rows = options.rows ?? 3;
    let body = `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>`;
    for (let r = 2; r <= rows; r++) {
      body += `<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>${n} row ${r}</t></is></c><c r="B${r}" s="1"><v>${r * 1.5}</v></c><c r="C${r}" s="2"><v>${46000 + r}</v></c></row>`;
    }
    if (options.formula) body += `<row r="${rows + 1}"><c r="B${rows + 1}"><f>SUM(B2:B${rows})</f><v>42</v></c></row>`;
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet ${NS}><sheetData>${body}</sheetData></worksheet>`;
  });
  return files;
}

test("xlsx: fills, bold, alignment, merged cells and column widths are kept", async () => {
  const files = workbookFiles();
  files["xl/styles.xml"] = `<styleSheet ${NS}><fonts count="2"><font><sz val="11"/><color theme="1"/><name val="Calibri"/></font><font><b/><i/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F7A4D"/></patternFill></fill></fills><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" xfId="0" applyFont="1" applyFill="1"><alignment horizontal="center"/></xf></cellXfs></styleSheet>`;
  files["xl/theme/theme1.xml"] = `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F4E79"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="5B9BD5"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A9D08E"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="4472C4"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme></a:themeElements></a:theme>`;
  files["xl/_rels/workbook.xml.rels"] = files["xl/_rels/workbook.xml.rels"].replace(
    "</Relationships>",
    `<Relationship Id="rIdT" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>`,
  );
  files["xl/worksheets/sheet1.xml"] = `<worksheet ${NS}><cols><col min="1" max="1" width="40" customWidth="1"/></cols><sheetData><row r="1"><c r="A1" t="inlineStr" s="1"><is><t>Title</t></is></c><c r="B1" s="1"/></row><row r="2"><c r="A2" t="inlineStr" s="0"><is><t>Body</t></is></c></row></sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells></worksheet>`;
  const r = await parseSpreadsheet(zipOf(files), "styled.xlsx");
  assert.ok(r.ok, JSON.stringify(r));
  const s = r.workbook.sheets[0];
  const title = s.rows.get(0)?.get(0);
  const look = s.looks?.[title?.s ?? -1];
  assert.equal(title?.t, "Title");
  assert.equal(look?.b, 1);
  assert.equal(look?.i, 1);
  assert.equal(look?.c, "#FFFFFF");
  assert.equal(look?.f, "#1F7A4D");
  assert.equal(look?.a, "center");
  assert.deepEqual(s.merges, [{ r: 0, c: 0, rows: 1, cols: 2 }]);
  assert.ok((s.colPx?.[0] ?? 0) >= 280);
  assert.equal(s.rows.get(1)?.get(0)?.t, "Body");
  assert.equal(s.rows.get(1)?.get(0)?.s, undefined);
  assert.equal(look?.z, 19);
});

test("xlsx: wrapped text, row height, pictures and empty styled rows", async () => {
  const png = Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 248, 207, 192, 0, 0, 0, 3, 0, 1, 0, 5, 254, 2, 254, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
  ]);
  const files = workbookFiles();
  files["xl/styles.xml"] = `<styleSheet ${NS}><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><u/><sz val="9"/><color rgb="FF2F5496"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFC5E0B3"/></patternFill></fill></fills><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0"/><xf numFmtId="0" fontId="1" fillId="1"><alignment horizontal="left" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="0"/></cellXfs></styleSheet>`;
  files["xl/worksheets/sheet1.xml"] = `<worksheet ${NS} ${RNS}><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="5"/></cols><sheetData><row r="1" ht="30" customHeight="1"><c r="A1" t="inlineStr" s="1"><is><t>Wrapped note</t></is></c></row><row r="80"><c r="A80" s="2"/></row></sheetData><drawing r:id="rId1"/></worksheet>`;
  files["xl/worksheets/_rels/sheet1.xml.rels"] = `<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>`;
  files["xl/drawings/drawing1.xml"] = `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:oneCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>914400</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="1828800" cy="914400"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="logo.png"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;
  files["xl/drawings/_rels/drawing1.xml.rels"] = `<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.png"/></Relationships>`;
  files["xl/media/logo.png"] = png;
  const r = await parseSpreadsheet(zipOf(files), "layout.xlsx");
  assert.ok(r.ok, JSON.stringify(r));
  const s = r.workbook.sheets[0];
  assert.equal(s.rowCount, 1);
  assert.equal(s.rowPx?.[0], 40);
  const look = s.looks?.[s.rows.get(0)?.get(0)?.s ?? -1];
  assert.equal(look?.w, 1);
  assert.equal(look?.u, 1);
  assert.equal(look?.b, 1);
  assert.equal(look?.z, 12);
  assert.equal(look?.c, "#2F5496");
  assert.equal(look?.f, "#C5E0B3");
  assert.equal(s.images?.length, 1);
  assert.equal(s.images?.[0].c, 1);
  assert.equal(s.images?.[0].w, 192);
  assert.equal(s.images?.[0].x, 96);
  assert.ok(s.images?.[0].src.startsWith("data:image/png;base64,"));
  const widths = computeColumnWidths(s);
  assert.ok(widths[0] < 56);
  const wide = {
    ...s,
    colCount: 3,
    rows: new Map([[0, new Map([[0, { t: "Hello there" }], [2, { t: "X" }]])]]),
    merges: undefined,
    looks: undefined,
  };
  assert.equal(overflowWidth(wide, [40, 40, 200], 0, 0), 80);
});

test("xlsx: shared strings, rich text runs, entities, currency and date formats", async () => {
  const r = await parseSpreadsheet(zipOf(workbookFiles()), "book.xlsx");
  assert.ok(r.ok, JSON.stringify(r));
  const s = r.workbook.sheets[0];
  assert.equal(s.letters, true);
  assert.deepEqual(sheetRows(s), [
    ["Severity", "Critical", "A & B – C"],
    ["One row 2", "$3.00", "12/11/25"],
    ["One row 3", "$4.50", "12/12/25"],
  ]);
  assert.equal(s.rows.get(1)?.get(1)?.n, 1);
});

test("xlsx: multi-sheet workbook keeps sheet names and order", async () => {
  const r = await parseSpreadsheet(zipOf(workbookFiles({ sheets: ["Summary", "By Asset", "SLA Policy"] })), "multi.xlsm");
  assert.ok(r.ok);
  assert.equal(r.workbook.kind, "xlsm");
  assert.deepEqual(r.workbook.sheets.map((s) => s.name), ["Summary", "By Asset", "SLA Policy"]);
  assert.equal(r.workbook.sheets[2].rows.get(1)?.get(0)?.t, "SLA Policy row 2");
});

test("xlsx: formulas show their cached computed value", async () => {
  const r = await parseSpreadsheet(zipOf(workbookFiles({ formula: true })), "f.xlsx");
  assert.ok(r.ok);
  assert.equal(r.workbook.sheets[0].rows.get(3)?.get(1)?.t, "42");
});

test("size cap: only the first 50,000 rows are kept and the notice says so", async () => {
  const r = await parseSpreadsheet(zipOf(workbookFiles({ rows: 50_010 })), "big.xlsx");
  assert.ok(r.ok);
  const s = r.workbook.sheets[0];
  assert.equal(s.totalRows, 50_010);
  assert.equal(s.rowCount, 50_000);
  assert.equal(s.rows.has(49_999), true);
  assert.equal(s.rows.has(50_000), false);
  assert.equal(capNotice(s), "Showing first 50,000 of 50,010 rows. Download for full file.");
});

test("size cap: csv rows are capped too", async () => {
  const lines = ["id,v"];
  for (let i = 0; i < 50_005; i++) lines.push(`${i},x`);
  const r = await parseSpreadsheet(enc.encode(lines.join("\n")), "big.csv");
  assert.ok(r.ok);
  assert.equal(r.workbook.sheets[0].totalRows, 50_006);
  assert.equal(r.workbook.sheets[0].rowCount, 50_000);
});

test("no cap notice for small sheets", async () => {
  const r = await parseSpreadsheet(enc.encode("a,b\n1,2"), "s.csv");
  assert.ok(r.ok);
  assert.equal(capNotice(r.workbook.sheets[0]), null);
});

// ---------- error states ----------

test("errors: empty files", async () => {
  for (const name of ["empty.xlsx", "empty.csv", "empty.xls"]) {
    const r = await parseSpreadsheet(new Uint8Array(0), name);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.error.code, "empty");
  }
  const blank = await parseSpreadsheet(enc.encode("\n\n"), "blank.csv");
  assert.equal(blank.ok, false);
  if (!blank.ok) assert.equal(blank.error.code, "empty");
});

test("errors: corrupt xlsx (truncated zip, garbage)", async () => {
  const good = zipOf(workbookFiles());
  for (const bad of [good.subarray(0, 200), enc.encode("PK\x03\x04garbage"), enc.encode("not a spreadsheet at all")]) {
    const r = await parseSpreadsheet(bad, "broken.xlsx");
    assert.equal(r.ok, false, JSON.stringify(r));
    if (!r.ok) assert.equal(r.error.code, "corrupt");
  }
});

test("errors: password-protected workbook (compound file with EncryptedPackage)", async () => {
  const cfb = encryptedCfb();
  const r = await parseSpreadsheet(cfb, "secret.xlsx");
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error.code, "password");
});

/** Minimal CFB with a root and an EncryptedPackage stream stored in the mini stream. */
function encryptedCfb(): Uint8Array {
  const sector = 512;
  const out = new Uint8Array(sector * 5);
  const v = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  v.setUint16(0x1e, 9, true); // 512-byte sectors
  v.setUint16(0x20, 6, true); // 64-byte mini sectors
  v.setUint32(0x2c, 1, true); // one FAT sector
  v.setUint32(0x30, 1, true); // directory at sector 1
  v.setUint32(0x38, 4096, true); // mini cutoff
  v.setUint32(0x3c, 2, true); // mini FAT at sector 2
  v.setUint32(0x40, 1, true);
  v.setUint32(0x44, 0xfffffffe, true);
  for (let i = 0; i < 109; i++) v.setUint32(0x4c + i * 4, 0xffffffff, true);
  v.setUint32(0x4c, 0, true); // FAT sector = 0
  // FAT: sector 0 = FATSECT, 1 = end (dir), 2 = end (minifat), 3 = end (mini stream container)
  const fat = sector;
  for (let i = 0; i < sector / 4; i++) v.setUint32(fat + i * 4, 0xffffffff, true);
  v.setUint32(fat + 0 * 4, 0xfffffffd, true);
  v.setUint32(fat + 1 * 4, 0xfffffffe, true);
  v.setUint32(fat + 2 * 4, 0xfffffffe, true);
  v.setUint32(fat + 3 * 4, 0xfffffffe, true);
  // mini FAT: mini sector 0 -> end
  const mf = sector * 3;
  for (let i = 0; i < sector / 4; i++) v.setUint32(mf + i * 4, 0xffffffff, true);
  v.setUint32(mf, 0xfffffffe, true);
  const dir = sector * 2;
  const entry = (i: number, name: string, type: number, start: number, size: number) => {
    const p = dir + i * 128;
    for (let k = 0; k < name.length; k++) v.setUint16(p + k * 2, name.charCodeAt(k), true);
    v.setUint16(p + 64, (name.length + 1) * 2, true);
    out[p + 66] = type;
    v.setUint32(p + 116, start, true);
    v.setUint32(p + 120, size, true);
  };
  entry(0, "Root Entry", 5, 3, 64);
  entry(1, "EncryptedPackage", 2, 0, 16);
  entry(2, "EncryptionInfo", 2, 0, 16);
  return out;
}

// ---------- grid helpers ----------

test("grid: range TSV quotes cells with tabs, newlines and quotes", async () => {
  const r = await parseSpreadsheet(enc.encode('a,b\n"x\ty","say ""hi"""\nplain,"two\nlines"'), "t.csv");
  assert.ok(r.ok);
  const s = r.workbook.sheets[0];
  assert.equal(rangeToTsv(s, normalizeRange({ row: 0, col: 0 }, { row: 2, col: 1 })), 'a\tb\n"x\ty"\t"say ""hi"""\nplain\t"two\nlines"');
  assert.equal(rangeToTsv(s, { r1: 1, c1: 0, r2: 1, c2: 0 }), "x\ty".replace("x\ty", '"x\ty"'));
});

test("grid: find is case-insensitive and row-major", async () => {
  const r = await parseSpreadsheet(enc.encode("Severity,Asset\nCritical,web\nhigh,db\ncritical,api"), "t.csv");
  assert.ok(r.ok);
  assert.deepEqual(findCells(r.workbook.sheets[0], "CRIT"), [{ row: 1, col: 0 }, { row: 3, col: 0 }]);
  assert.deepEqual(findCells(r.workbook.sheets[0], "  "), []);
});

test("grid: column widths grow with content and are capped", async () => {
  const r = await parseSpreadsheet(enc.encode(`a,${"x".repeat(200)}\n1,2`), "t.csv");
  assert.ok(r.ok);
  const w = computeColumnWidths(r.workbook.sheets[0]);
  assert.ok(w[0] >= 56);
  assert.equal(w[1], 360);
});
