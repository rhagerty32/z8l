import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BLOB_SCHEME, createBlobStore } from "./blobStore.js";
import { htmlHasUnresolvedCid, messageHasLeftoverInlineChips, setInlineImageSink } from "./gmailMap.js";
import type { Message } from "./types.js";

function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-blobs-"));
  return { dir, store: createBlobStore(() => path.join(dir, "blobs")) };
}
const png = (seed: number) => Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(3000, seed)]);
const msg = (id: string, html: string, raw: string): Message => ({
  id,
  conversationID: "c",
  from: "a@x.com",
  sentAt: "2026-01-01T00:00:00Z",
  body: "",
  recipientEmails: [],
  attachments: [],
  htmlBody: html,
  rawHtmlBody: raw,
});

test("the same image is stored once, however many times it is put", () => {
  const { dir, store } = tmpStore();
  const a = store.put(png(1), "image/png");
  const b = store.put(png(1), "image/png");
  const c = store.put(png(2), "image/png");
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a!, new RegExp(`^${BLOB_SCHEME}://local/[a-f0-9]{64}\\.png$`));
  assert.equal(fs.readdirSync(path.join(dir, "blobs")).length, 2);
});

test("the protocol only serves files that are in the store", () => {
  const { store } = tmpStore();
  const url = store.put(png(3), "image/png")!;
  const hit = store.fileForRequest(url);
  assert.ok(hit);
  assert.equal(hit.mime, "image/png");
  assert.deepEqual(fs.readFileSync(hit.file), png(3));
  assert.equal(store.fileForRequest(`${BLOB_SCHEME}://local/../../etc/passwd`), null);
  assert.equal(store.fileForRequest(`${BLOB_SCHEME}://local/${"0".repeat(64)}.png`), null);
  assert.equal(store.fileForRequest("https://example.com/x.png"), null);
});

test("migration moves base64 images out of both HTML bodies into one blob", () => {
  const { store } = tmpStore();
  const b64 = png(4).toString("base64");
  const html = `<p>hi</p><img src="data:image/png;base64,${b64}">`;
  const raw = `<html><body>${html}</body></html>`;
  const cache = { messages: { c: [msg("m1", html, raw)] } };
  const before = JSON.stringify(cache).length;
  const result = store.migrateCache(cache);
  assert.deepEqual(result, { messages: 1, images: 2, failed: 0 });
  const m = cache.messages.c![0]!;
  assert.match(m.htmlBody!, new RegExp(`src="${BLOB_SCHEME}://local/[a-f0-9]{64}\\.png"`));
  assert.ok(m.rawHtmlBody!.includes(`${BLOB_SCHEME}://local/`));
  assert.ok(!m.htmlBody!.includes("base64"));
  assert.ok(JSON.stringify(cache).length < before / 10, "the cache got much smaller");
  const again = store.migrateCache(cache);
  assert.equal(again.images, 0, "running it again is a no-op");
  assert.equal(store.allReferencedBlobsExist(cache), true);
});

test("tiny inline images and svg stay inline", () => {
  const { store } = tmpStore();
  const tiny = Buffer.alloc(200, 1).toString("base64");
  const html = `<img src="data:image/gif;base64,${tiny}"><img src="data:image/svg+xml;base64,${tiny}">`;
  const cache = { messages: { c: [msg("m1", html, html)] } };
  assert.equal(store.migrateCache(cache).images, 0);
  assert.equal(cache.messages.c![0]!.htmlBody, html);
});

test("an image that cannot be written stays inline and the message is not rewritten", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-blobs-"));
  const blocker = path.join(dir, "blocked");
  fs.writeFileSync(blocker, "a file where the blob directory should be");
  const store = createBlobStore(() => path.join(blocker, "blobs"));
  const html = `<img src="data:image/png;base64,${png(5).toString("base64")}">`;
  const cache = { messages: { c: [msg("m1", html, html)] } };
  const result = store.migrateCache(cache);
  assert.equal(result.images, 0);
  assert.ok(result.failed > 0);
  assert.equal(cache.messages.c![0]!.htmlBody, html);
});

test("a missing blob is detected before the backup is dropped", () => {
  const { dir, store } = tmpStore();
  const html = `<img src="data:image/png;base64,${png(6).toString("base64")}">`;
  const cache = { messages: { c: [msg("m1", html, html)] } };
  store.migrateCache(cache);
  for (const f of fs.readdirSync(path.join(dir, "blobs"))) fs.rmSync(path.join(dir, "blobs", f));
  assert.equal(store.allReferencedBlobsExist(cache), false);
});

test("new syncs write inline cid images to the store through the sink", () => {
  const { store } = tmpStore();
  setInlineImageSink((mime, bytes) => store.put(bytes, mime));
  try {
    const m = msg("m1", `<img src="${store.put(png(7), "image/png")}">`, "");
    m.attachments = [{ id: "a", filename: "image001.png", byteCount: 1, kind: "image" }];
    assert.equal(messageHasLeftoverInlineChips(m), true, "blob URLs count as inlined images like data URLs do");
  } finally {
    setInlineImageSink(null);
  }
});

test("cid in an image description is not an unresolved picture", () => {
  assert.equal(htmlHasUnresolvedCid('<img alt="cid:image002.png@01DA" src="z8l-blob://local/abc.png">'), false);
  assert.equal(htmlHasUnresolvedCid('<img src="cid:image002.png@01DA">'), true);
});
