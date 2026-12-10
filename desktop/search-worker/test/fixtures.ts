/** Test fixtures: raw Gmail threads, a tiny stored ZIP writer (docx/xlsx/pptx) and a one-page PDF. */
import { crc32 } from "node:zlib";
import type { GmailMessage, GmailPayload, GmailThread } from "../../electron/gmailApi.ts";

export const ACCOUNT = "ryan@example.com";

const b64url = (text: string | Uint8Array) => Buffer.from(text).toString("base64url");

export type MessageSpec = {
  id: string;
  from: string;
  to?: string;
  subject: string;
  body: string;
  date?: string;
  labels?: string[];
  attachments?: { filename: string; mimeType: string; attachmentId: string; partId?: string; size?: number }[];
  headers?: Record<string, string>;
};

export function message(threadId: string, spec: MessageSpec): GmailMessage {
  const headers = [
    { name: "From", value: spec.from },
    { name: "To", value: spec.to ?? ACCOUNT },
    { name: "Subject", value: spec.subject },
    { name: "Date", value: spec.date ?? "Tue, 1 Dec 2026 10:00:00 -0700" },
    { name: "Message-ID", value: `<${spec.id}@mail.example.com>` },
    ...Object.entries(spec.headers ?? {}).map(([name, value]) => ({ name, value })),
  ];
  const textPart: GmailPayload = { partId: "0", mimeType: "text/plain", body: { data: b64url(spec.body), size: spec.body.length } };
  const parts: GmailPayload[] = [textPart];
  (spec.attachments ?? []).forEach((file, index) => {
    parts.push({
      partId: file.partId ?? String(index + 1),
      mimeType: file.mimeType,
      filename: file.filename,
      headers: [{ name: "Content-Disposition", value: `attachment; filename="${file.filename}"` }],
      body: { attachmentId: file.attachmentId, size: file.size ?? 1000 },
    });
  });
  const payload: GmailPayload =
    parts.length === 1
      ? { ...textPart, partId: "", headers }
      : { partId: "", mimeType: "multipart/mixed", headers, parts };
  return {
    id: spec.id,
    threadId,
    labelIds: spec.labels ?? ["INBOX"],
    snippet: spec.body.slice(0, 100),
    internalDate: String(Date.parse(spec.date ?? "Tue, 1 Dec 2026 10:00:00 -0700")),
    payload,
  };
}

export function thread(id: string, messages: MessageSpec[]): GmailThread {
  return { id, messages: messages.map((spec) => message(id, spec)) };
}

/** Stored (uncompressed) ZIP, enough for OOXML parts. */
export function zipStore(files: Record<string, string>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, "utf8");
    const nameBytes = Buffer.from(name, "utf8");
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  const count = Object.keys(files).length;
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, eocd]));
}

export function docxBytes(paragraphs: string[]): Uint8Array {
  const body = paragraphs.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join("");
  return zipStore({
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  });
}

export function pptxBytes(slides: string[]): Uint8Array {
  const files: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
  };
  slides.forEach((text, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] =
      `<?xml version="1.0"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  });
  return zipStore(files);
}

export function xlsxBytes(rows: string[][]): Uint8Array {
  const strings: string[] = [];
  const index = (s: string) => {
    let i = strings.indexOf(s);
    if (i < 0) {
      strings.push(s);
      i = strings.length - 1;
    }
    return i;
  };
  const cols = "ABCDEFGHIJ";
  const sheetRows = rows
    .map((row, r) => `<row r="${r + 1}">${row.map((v, c) => `<c r="${cols[c]}${r + 1}" t="s"><v>${index(v)}</v></c>`).join("")}</row>`)
    .join("");
  return zipStore({
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`,
    "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Quote" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`,
  });
}

/** A valid one-page PDF with one line of Helvetica text. */
export function pdfBytes(text: string): Uint8Array {
  const escaped = text.replace(/[\\()]/g, (c) => `\\${c}`);
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

/** Model files for semantic tests, if present on this machine. */
export function testModelDir(): string | null {
  const dir = process.env.Z8L_TEST_MODEL_DIR;
  return dir && dir.length > 0 ? dir : null;
}
