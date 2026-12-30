import assert from "node:assert/strict";
import test from "node:test";
import { makeIndex } from "../test/harness.ts";
import { thread } from "../test/fixtures.ts";
import { quantize } from "./vectors.ts";

test("the query embedder loads on first semantic query, not before, and only once", async () => {
  const ix = makeIndex();
  ix.add(
    thread("t-a", [{ id: "m-a", from: "Sam <sam@x.com>", subject: "Lunch", body: "Want to grab lunch Friday?", labels: ["INBOX"] }]),
  );
  // One stored vector so semanticReady can be true before the session exists.
  const chunk = ix.store.unembedded(1)[0]!;
  const vector = quantize(Float32Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0)));
  ix.store.setVectors([{ id: chunk.id, vector }]);
  ix.engine.loadAllVectors();

  let loads = 0;
  ix.engine.embedderProvider = async () => {
    loads += 1;
    return { embedQuery: async () => vector };
  };
  assert.equal(ix.engine.semanticReady, true);
  assert.equal(loads, 0);

  await ix.search("lunch friday plans");
  assert.equal(loads, 1);
  await ix.search("lunch friday plans");
  assert.equal(loads, 1);
});

test("a failed lazy load still returns exact results", async () => {
  const ix = makeIndex();
  ix.add(
    thread("t-a", [{ id: "m-a", from: "Sam <sam@x.com>", subject: "Lunch", body: "Want to grab lunch Friday?", labels: ["INBOX"] }]),
  );
  const chunk = ix.store.unembedded(1)[0]!;
  const vector = quantize(Float32Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0)));
  ix.store.setVectors([{ id: chunk.id, vector }]);
  ix.engine.loadAllVectors();
  ix.engine.embedderProvider = async () => null;
  const out = await ix.search("lunch");
  assert.deepEqual(out.final!.map((hit) => hit.gmailThreadId), ["t-a"]);
});
