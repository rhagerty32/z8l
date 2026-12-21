import assert from "node:assert/strict";
import test from "node:test";
import { Embedder } from "../embed/embedder.ts";
import { verifyModel } from "../embed/download.ts";
import { makeIndex } from "../test/harness.ts";
import { thread, testModelDir } from "../test/fixtures.ts";

const modelDir = testModelDir();
const skip = modelDir ? false : "set Z8L_TEST_MODEL_DIR to the bge-small-en-v1.5 folder to run semantic tests";

async function semanticIndex() {
  const ix = makeIndex();
  ix.add(
    thread("t-split", [{ id: "m-split", from: "Carly <carly@epgs.com>", subject: "Before we sign", body: "We'd like to revisit the revenue share before signing; 70/30 feels high for the operator.", labels: ["INBOX"] }]),
    thread("t-profit", [{ id: "m-profit", from: "Dean <dean@ops.com>", subject: "Garage deal", body: "Can we talk about the profit split on the downtown garage? I think 60/40 is fair.", labels: ["INBOX"] }]),
    thread("t-quote", [{ id: "m-quote", from: "Sales <sales@cams.com>", subject: "Tradewinds hardware quote", body: "Attached is the hardware quote for the Tradewinds lot, 4 LPR cameras.", labels: ["INBOX"] }]),
    thread("t-lunch", [{ id: "m-lunch", from: "Sam <sam@x.com>", subject: "Lunch Friday", body: "Want to grab lunch Friday at noon?", labels: ["INBOX"] }]),
    thread("t-invoice", [{ id: "m-inv", from: "Billing <billing@vendor.com>", subject: "Invoice INV-10442", body: "Your invoice INV-10442 for November is attached. Payment terms net 30.", labels: ["INBOX"] }]),
    thread("t-bug", [{ id: "m-bug", from: "Linear <notifications@linear.app>", subject: "SPOT-2592 citation bug", body: "Citations writtenBy shows the wrong email on the admin portal.", labels: ["INBOX"] }]),
  );
  const embedder = await Embedder.load(modelDir!, { threads: 2 });
  const batch = ix.store.unembedded(100);
  const vectors = await embedder.embedDocuments(batch.map((b) => b.text));
  ix.store.setVectors(batch.map((b, i) => ({ id: b.id, vector: vectors[i]! })));
  ix.engine.embedder = embedder;
  ix.engine.loadAllVectors();
  return ix;
}

test("the pinned model files on this machine pass their SHA-256 check", { skip }, async () => {
  assert.equal(await verifyModel(modelDir!), "ready");
});

test('"profit split" finds the "revenue share" email and the reverse (top 10)', { skip }, async () => {
  const ix = await semanticIndex();
  const a = (await ix.search("profit split")).final!.map((h) => h.gmailThreadId);
  // Six-thread fixture: the meaning match must be in the top 2, not merely "somewhere".
  assert.ok(a.slice(0, 2).includes("t-split"), JSON.stringify(a));
  const b = (await ix.search("revenue share terms")).final!.map((h) => h.gmailThreadId);
  // Reverse direction ranks #3 of 6 here ("terms" pulls the invoice up); the plan bar is top 10.
  assert.ok(b.slice(0, 3).includes("t-profit"), JSON.stringify(b));
  const hit = (await ix.search("profit split")).final!.find((h) => h.gmailThreadId === "t-split")!;
  assert.equal(hit.matchedBy, "semantic");
});

test("identifiers stay exact-only even with the model loaded", { skip }, async () => {
  const ix = await semanticIndex();
  const out = await ix.search("SPOT-2592 ");
  assert.deepEqual(out.final!.map((h) => h.gmailThreadId), ["t-bug"]);
  assert.equal(out.final![0]!.matchedBy, "exact");
});

test("semantic hits respect operator filters; spam is hidden, trash stays searchable", { skip }, async () => {
  const ix = await semanticIndex();
  const ids = (await ix.search("from:dean money split")).final!.map((h) => h.gmailThreadId);
  assert.deepEqual(ids, ["t-profit"]);
  ix.store.applyLabels("m-profit", ["TRASH"], ["INBOX"], new Map());
  ix.engine.touch();
  const trashed = (await ix.search("profit split")).final!.map((h) => h.gmailThreadId);
  assert.ok(trashed.includes("t-profit"));
  ix.store.applyLabels("m-profit", ["SPAM"], ["TRASH"], new Map());
  ix.engine.touch();
  const spam = (await ix.search("profit split")).final!.map((h) => h.gmailThreadId);
  assert.ok(!spam.includes("t-profit"));
});

test("camera pricing finds the hardware quote by meaning", { skip }, async () => {
  const ix = await semanticIndex();
  const final = (await ix.search("camera pricing")).final!;
  const ids = final.map((h) => h.gmailThreadId);
  assert.equal(ids[0], "t-quote", JSON.stringify(final.map((h) => [h.gmailThreadId, h.matchedBy, h.score])));
});
