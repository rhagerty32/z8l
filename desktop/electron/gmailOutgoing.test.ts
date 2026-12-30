import assert from "node:assert/strict";
import test from "node:test";
import { buildRfc822, exclusiveRecipientLanes } from "./gmailOutgoing.js";

const HUB = "abc123@bcc.hubspot.com";

test("HubSpot logging addresses are forced into Bcc and dropped from To and Cc", () => {
  const lanes = exclusiveRecipientLanes(
    ["maya@northline.co", HUB],
    ["jordan@northline.co", HUB],
    ["audit@z8l.app"],
  );
  assert.deepEqual(lanes.to, ["maya@northline.co"]);
  assert.deepEqual(lanes.cc, ["jordan@northline.co"]);
  assert.deepEqual(lanes.bcc, ["audit@z8l.app", HUB]);
});

test("the RFC822 message puts HubSpot only on Bcc", () => {
  const raw = buildRfc822({
    fromName: "Ryan",
    fromEmail: "ryan@spotparking.app",
    to: ["maya@northline.co"],
    cc: [HUB, "jordan@northline.co"],
    bcc: [],
    subject: "Quote",
    body: "Hi",
    attachments: [],
  }).toString("utf8");
  assert.match(raw, /^To: maya@northline\.co$/m);
  assert.match(raw, /^Cc: jordan@northline\.co$/m);
  assert.doesNotMatch(raw, /^Cc:.*bcc\.hubspot\.com/m);
  assert.match(raw, /^Bcc: abc123@bcc\.hubspot\.com$/m);
});

// ---- Formatting fidelity at the MIME layer ----
// A fake transport captures the exact raw message buildRfc822 produces;
// decoding its base64 parts must reproduce the typed bodies byte-for-byte.

function decodeParts(raw: string): { plain?: string; html?: string } {
  const parts: { plain?: string; html?: string } = {};
  const blocks = raw.split(/\r\n--z8l[^\r\n]*\r\n/);
  for (const block of blocks) {
    const type = /Content-Type: (text\/plain|text\/html)/.exec(block)?.[1];
    if (!type) continue;
    const body = block.split("\r\n\r\n")[1] ?? "";
    const decoded = Buffer.from(body.replace(/[\r\n]/g, "").replace(/--$/, ""), "base64").toString("utf8");
    // First part wins: a text/plain attachment must not overwrite the body.
    if (type === "text/plain") parts.plain ??= decoded;
    else parts.html ??= decoded;
  }
  if (parts.plain === undefined && raw.includes('Content-Type: text/plain')) {
    const body = raw.split("\r\n\r\n")[1] ?? "";
    parts.plain = Buffer.from(body.replace(/[\r\n]/g, ""), "base64").toString("utf8");
  }
  return parts;
}

async function fakeTransportSend(body: string, htmlBody?: string, attachments = false) {
  let captured: Buffer | undefined;
  const transport = async (raw: Buffer) => {
    captured = raw;
    return { id: "fake-1", threadId: "fake-t" };
  };
  await transport(
    buildRfc822({
      fromName: "Ryan",
      fromEmail: "ryan@spotparking.app",
      to: ["ryanhagerty@muse.ai"],
      cc: [],
      bcc: [],
      subject: "formatting",
      body,
      htmlBody,
      attachments: attachments
        ? [{ filename: "note.txt", mimeType: "text/plain", data: Buffer.from("attached") }]
        : [],
    }),
  );
  return decodeParts(captured!.toString("utf8"));
}

test("MIME text/plain is byte-faithful across the formatting matrix", async () => {
  const cases: [string, string][] = [
    ["single newline", "one\ntwo"],
    ["one blank line", "one\n\ntwo"],
    ["two blank lines", "one\n\n\ntwo"],
    ["three blank lines", "one\n\n\n\ntwo"],
    ["leading blank lines", "\n\nhi"],
    ["trailing blank lines", "hi\n\n"],
    ["trailing spaces", "hi   \nthere  "],
    ["tabs and indentation", "\tindented\n  two spaces\n    four"],
    ["long line", "x".repeat(2000)],
    ["list", "- one\n- two\n3. three"],
    ["quote", "> quoted\n>\n> more"],
    ["link", "see the docs (https://example.com/docs)"],
    ["emoji/unicode", "héllo 🌍 — ünïcode ✓"],
    ["signature placement", "hi\n\n-- \nRyan\nSpot Parking"],
  ];
  for (const [name, body] of cases) {
    const { plain } = await fakeTransportSend(body);
    assert.equal(plain, body, name);
  }
});

test("MIME text/html is byte-faithful, including edge blank lines", async () => {
  const html =
    '<div dir="ltr"><div><br></div><div>hi   </div><div><br></div><div><br></div><div>\tbye 🌍</div></div>';
  const parts = await fakeTransportSend("\nhi   \n\n\n\tbye 🌍", html);
  assert.equal(parts.html, html);
  assert.equal(parts.plain, "\nhi   \n\n\n\tbye 🌍");
});

test("MIME fidelity holds with attachments (multipart/mixed wrapping)", async () => {
  const body = "\n\nhello\n\n\nworld  \n";
  const html = '<div dir="ltr"><div><br></div><div>hello</div></div>';
  const parts = await fakeTransportSend(body, html, true);
  assert.equal(parts.plain, body);
  assert.equal(parts.html, html);
});

test("whitespace-only HTML produces no HTML part; blank-line text still sends", async () => {
  const parts = await fakeTransportSend("\n\n", "   \n  ");
  assert.equal(parts.html, undefined);
  assert.equal(parts.plain, "\n\n");
});
