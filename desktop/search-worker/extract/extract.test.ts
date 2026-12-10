import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { extractAttachment } from "./index.ts";
import { docxBytes, pdfBytes, pptxBytes, xlsxBytes, thread, ACCOUNT } from "../test/fixtures.ts";
import { makeIndex } from "../test/harness.ts";

test("PDF, DOCX, XLSX, PPTX, CSV, HTML and TXT bodies come out as text", async () => {
  const pdf = await extractAttachment(pdfBytes("Tradewinds lot needs four LPR cameras"), "quote.pdf", "application/pdf");
  assert.equal(pdf.status, "ok");
  assert.match(pdf.text, /four LPR cameras/);
  const docx = await extractAttachment(docxBytes(["Master services agreement", "Indemnification clause seventeen"]), "msa.docx", "");
  assert.equal(docx.status, "ok");
  assert.match(docx.text, /Indemnification clause seventeen/);
  const xlsx = await extractAttachment(xlsxBytes([["Item", "Price"], ["Gate arm", "1450"]]), "quote.xlsx", "");
  assert.equal(xlsx.status, "ok");
  assert.match(xlsx.text, /Item: Gate arm; Price: 1450/);
  const pptx = await extractAttachment(pptxBytes(["Quarterly kickoff", "Enforcement roadmap"]), "deck.pptx", "");
  assert.equal(pptx.status, "ok");
  assert.match(pptx.text, /Enforcement roadmap/);
  const csv = await extractAttachment(new TextEncoder().encode("plate,lot\n7ABC123,Naples\n"), "reads.csv", "text/csv");
  assert.match(csv.text, /plate: 7ABC123/);
  const html = await extractAttachment(new TextEncoder().encode("<p>Hello <b>gate</b></p>"), "note.html", "text/html");
  assert.match(html.text, /Hello gate/);
  const txt = await extractAttachment(new TextEncoder().encode("plain words"), "a.txt", "text/plain");
  assert.equal(txt.text, "plain words");
});

test("broken, empty, oversized and unknown files get a status, never an exception", async () => {
  assert.equal((await extractAttachment(new Uint8Array([1, 2, 3]), "bad.pdf", "application/pdf")).status, "corrupt");
  assert.equal((await extractAttachment(new Uint8Array([1, 2, 3]), "bad.docx", "")).status, "corrupt");
  assert.equal((await extractAttachment(new Uint8Array(0), "a.txt", "")).status, "empty");
  assert.equal((await extractAttachment(new Uint8Array(16 * 1000 * 1000), "big.pdf", "")).status, "too_large");
  assert.equal((await extractAttachment(new Uint8Array([1]), "photo.heic", "image/heic")).status, "unsupported");
});

test("a file forwarded to many threads is extracted once and found from every thread", async () => {
  const ix = makeIndex();
  const bytes = pdfBytes("Exclusive parking operator revenue clause");
  const sha = createHash("sha256").update(bytes).digest("hex");
  const threads = ["t-f1", "t-f2", "t-f3"].map((id, i) =>
    thread(id, [{ id: `m-${id}`, from: "Carly <carly@epgs.com>", to: ACCOUNT, subject: `Contract ${i}`, body: "See attached.", labels: ["INBOX"],
      attachments: [{ filename: "contract.pdf", mimeType: "application/pdf", attachmentId: `a-${id}`, partId: "1" }] }]),
  );
  ix.add(...threads);
  const extracted = await extractAttachment(bytes, "contract.pdf", "application/pdf");
  ix.store.addExtractedAttachment({ gmailMessageId: "m-t-f1", partId: "1", filename: "contract.pdf", mimeType: "application/pdf", sha, byteCount: bytes.byteLength, status: extracted.status, text: extracted.text });
  assert.ok(ix.store.copyAttachment("m-t-f2", "1", "contract.pdf", "application/pdf", sha));
  assert.ok(ix.store.copyAttachment("m-t-f3", "1", "contract.pdf", "application/pdf", sha));
  ix.engine.touch();
  const rows = ix.db.prepare("SELECT COUNT(*) AS n FROM attachments_indexed").get() as { n: number };
  assert.equal(Number(rows.n), 1);
  const ids = (await ix.search("operator revenue clause ")).final!.map((h) => h.gmailThreadId).sort();
  assert.deepEqual(ids, ["t-f1", "t-f2", "t-f3"]);
  const hit = (await ix.search("operator revenue clause ")).final![0]!;
  assert.equal(hit.source, "attachment");
  assert.equal(hit.filename, "contract.pdf");
});
