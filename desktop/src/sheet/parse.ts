import { CFB_SIG, SheetCorruptError, SheetPasswordError, ZIP_SIG, startsWith } from "./bytes.ts";
import { readCfbStreams } from "./cfb.ts";
import { csvToSheet } from "./csv.ts";
import { sheetKind } from "./detect.ts";
import { decodeDelimitedBytes } from "./encoding.ts";
import { MAX_FILE_BYTES, parseError, sheetHasCells, type SheetData, type SheetParseResult } from "./model.ts";
import { parseXls } from "./biff.ts";
import { parseXlsx } from "./xlsx.ts";

/** Turn attachment bytes into sheets, or a clean error (empty, corrupt, password, too large). */

function isEncryptedCfb(bytes: Uint8Array): boolean {
  try {
    const streams = readCfbStreams(bytes);
    return streams.has("EncryptedPackage") || streams.has("EncryptionInfo");
  } catch {
    return false;
  }
}

export async function parseSpreadsheet(bytes: Uint8Array, filename: string, mime?: string | null): Promise<SheetParseResult> {
  if (bytes.byteLength === 0) return parseError("empty");
  if (bytes.byteLength > MAX_FILE_BYTES) return parseError("too-large");
  const kind = sheetKind(filename, mime) ?? (startsWith(bytes, ZIP_SIG) ? "xlsx" : startsWith(bytes, CFB_SIG) ? "xls" : "csv");
  try {
    let sheets: SheetData[];
    if (kind === "csv" || kind === "tsv") {
      const { text } = decodeDelimitedBytes(bytes);
      if (!text.trim()) return parseError("empty");
      sheets = [csvToSheet(text, "Sheet1", kind === "tsv" ? { delimiter: "\t" } : {})];
    } else if (startsWith(bytes, CFB_SIG)) {
      if (isEncryptedCfb(bytes)) return parseError("password");
      sheets = parseXls(bytes);
    } else if (startsWith(bytes, ZIP_SIG)) {
      sheets = await parseXlsx(bytes);
    } else if (kind === "xlsx" || kind === "xlsm" || kind === "xls") {
      // Named as Excel but neither a zip (OOXML) nor a compound file (BIFF).
      throw new SheetCorruptError("Not an Excel file");
    } else {
      // Some exports are HTML tables or delimited text.
      const { text } = decodeDelimitedBytes(bytes);
      if (/^\s*<(!doctype|html|table|\?xml)/i.test(text) && /<table/i.test(text)) return parseError("corrupt");
      if (!text.trim()) return parseError("empty");
      sheets = [csvToSheet(text, "Sheet1")];
    }
    if (!sheets.length || !sheets.some(sheetHasCells)) return parseError("empty");
    return { ok: true, workbook: { kind, sheets } };
  } catch (error) {
    if (error instanceof SheetPasswordError) return parseError("password");
    if (error instanceof SheetCorruptError) return parseError("corrupt");
    const message = error instanceof Error ? error.message : String(error);
    if (/password|encrypt/i.test(message)) return parseError("password");
    return parseError("corrupt");
  }
}
