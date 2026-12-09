import assert from "node:assert/strict";
import test from "node:test";
import { isDocxAttachment } from "./detect.ts";
import { parseDocx } from "./parse.ts";
import { documentHasContent, parseDocumentXml, parseRels, readNumbering, readStyles, type DocxContext } from "./parseDocument.ts";
import type { DocxBlock, DocxParagraph, DocxTable } from "./model.ts";

const emptyCtx = (): DocxContext => ({ rels: new Map(), styles: new Map(), numbering: new Map(), images: new Map() });

function paragraph(block: DocxBlock): DocxParagraph {
  assert.equal(block.kind, "p");
  return block as DocxParagraph;
}

function text(block: DocxParagraph): string {
  return block.inlines.map((inline) => (inline.type === "text" ? inline.text : "")).join("");
}

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Lease</w:t></w:r></w:p>
    <w:p>
      <w:r><w:rPr><w:b/></w:rPr><w:t>Bold</w:t></w:r>
      <w:r><w:t xml:space="preserve"> and </w:t></w:r>
      <w:r><w:rPr><w:i/><w:u w:val="single"/></w:rPr><w:t>italic</w:t></w:r>
    </w:p>
    <w:p><w:pPr><w:jc w:val="center"/></w:pPr>
      <w:hyperlink r:id="rId1"><w:r><w:t>example</w:t></w:r></w:hyperlink>
    </w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>First item</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Bullet</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>B1 &amp; co</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p>
      <w:del><w:r><w:t>removed</w:t></w:r></w:del>
      <w:ins><w:r><w:t>kept</w:t></w:r></w:ins>
    </w:p>
    <w:sdt><w:sdtContent><w:p><w:r><w:t>Inside a control</w:t></w:r></w:p></w:sdtContent></w:sdt>
  </w:body>
</w:document>`;

test("docx files are detected by extension or mime, not by a misleading extension", () => {
  assert.equal(isDocxAttachment("Lease.docx", null), true);
  assert.equal(isDocxAttachment("LEASE.DOCX", "application/octet-stream"), true);
  assert.equal(isDocxAttachment("blob", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), true);
  assert.equal(isDocxAttachment("notes.docx.pdf", null), false);
  assert.equal(isDocxAttachment("photo.png", null), false);
});

test("a document keeps headings, runs, links, lists, tables, and drops tracked deletions", () => {
  const ctx = emptyCtx();
  ctx.rels = parseRels(`<Relationships>
    <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/lease" TargetMode="External"/>
  </Relationships>`);
  ctx.styles = readStyles(`<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
    <w:style w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
  </w:styles>`);
  ctx.numbering = readNumbering(`<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
    <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
    <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
    <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
  </w:numbering>`);
  const doc = parseDocumentXml(SAMPLE, ctx);
  assert.equal(documentHasContent(doc), true);
  const [title, runs, link, numbered, bullet, table, edited, control] = doc.blocks;
  assert.equal(paragraph(title).level, 1);
  assert.equal(text(paragraph(title)), "Lease");
  const rich = paragraph(runs);
  assert.equal(text(rich), "Bold and italic");
  assert.equal(rich.inlines[0]?.type === "text" && rich.inlines[0].bold, true);
  assert.equal(rich.inlines[2]?.type === "text" && rich.inlines[2].italic, true);
  assert.equal(rich.inlines[2]?.type === "text" && rich.inlines[2].underline, true);
  const linked = paragraph(link);
  assert.equal(linked.align, "center");
  assert.equal(linked.inlines[0]?.type === "text" && linked.inlines[0].href, "https://example.com/lease");
  assert.deepEqual(paragraph(numbered).list, { kind: "number", level: 0 });
  assert.deepEqual(paragraph(bullet).list, { kind: "bullet", level: 0 });
  const grid = table as DocxTable;
  assert.equal(grid.kind, "table");
  assert.equal(text(paragraph(grid.rows[0][0].blocks[0])), "A1");
  assert.equal(text(paragraph(grid.rows[0][1].blocks[0])), "B1 & co");
  assert.equal(text(paragraph(edited)), "kept");
  assert.equal(text(paragraph(control)), "Inside a control");
});

test("a stored docx zip previews, and an empty or broken file does not", async () => {
  const xml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello from Word</w:t></w:r></w:p></w:body></w:document>`;
  const result = await parseDocx(storedZip({ "word/document.xml": xml }));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(text(paragraph(result.doc.blocks[0])), "Hello from Word");
  const empty = await parseDocx(storedZip({ "word/document.xml": `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p></w:p></w:body></w:document>` }));
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.error.code, "empty");
  const broken = await parseDocx(new Uint8Array([1, 2, 3, 4]));
  assert.equal(broken.ok, false);
  if (!broken.ok) assert.equal(broken.error.code, "corrupt");
});

function crc32(data: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < data.length; i++) {
    c ^= data[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** A zip of stored (uncompressed) entries, enough for the docx reader. */
function storedZip(files: Record<string, string>): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, contents] of Object.entries(files)) {
    const fileName = new TextEncoder().encode(name);
    const data = new TextEncoder().encode(contents);
    const crc = crc32(data);
    const local = new Uint8Array(30 + fileName.length + data.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(8, 0, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, data.length, true);
    view.setUint32(22, data.length, true);
    view.setUint16(26, fileName.length, true);
    local.set(fileName, 30);
    local.set(data, 30 + fileName.length);
    locals.push(local);
    const central = new Uint8Array(46 + fileName.length);
    const cd = new DataView(central.buffer);
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, data.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, fileName.length, true);
    cd.setUint32(42, offset, true);
    central.set(fileName, 46);
    centrals.push(central);
    offset += local.length;
  }
  const cdSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const end = new DataView(eocd.buffer);
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, centrals.length, true);
  end.setUint16(10, centrals.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of [...locals, ...centrals, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}
