import assert from "node:assert/strict";
import test from "node:test";
import { replyPlaceholderText } from "./replyPlaceholder.ts";

test("reply placeholder names", () => {
  assert.equal(replyPlaceholderText([]), "Reply…");
  assert.equal(replyPlaceholderText([{ name: "Cooper Young", email: "cooper@x.com" }]), "Reply to Cooper");
  assert.equal(
    replyPlaceholderText([
      { name: "Cooper Young", email: "cooper@x.com" },
      { name: "Dean Smith", email: "dean@x.com" },
    ]),
    "Reply to Cooper, Dean",
  );
  assert.equal(
    replyPlaceholderText([
      { name: "Cooper Young", email: "cooper@x.com" },
      { name: "Dean Smith", email: "dean@x.com" },
      { name: "Kara Camp", email: "kara@x.com" },
      { name: "Dakota Turner", email: "dakota@x.com" },
    ]),
    "Reply to Cooper, Dean +2 more",
  );
});

test("reply placeholder falls back to email local-part and dedupes", () => {
  assert.equal(replyPlaceholderText([{ email: "cooper.young@x.com" }]), "Reply to Cooper");
  assert.equal(replyPlaceholderText([{ name: "dean@x.com", email: "dean@x.com" }]), "Reply to Dean");
  assert.equal(
    replyPlaceholderText([
      { name: "Cooper Young", email: "cooper@x.com" },
      { name: "Cooper Young", email: "COOPER@x.com" },
    ]),
    "Reply to Cooper",
  );
});
