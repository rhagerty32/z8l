import assert from "node:assert/strict";
import test from "node:test";
import { composeAnswer, looksLikeQuestion, type AnswerSource } from "./answer.ts";
import { correctTerm, levenshtein } from "./correct.ts";

const source = (partial: Partial<AnswerSource>): AnswerSource => ({
  conversationId: "c1", gmailThreadId: "t1", subject: "Invoice", fromName: "Dakota",
  sentAt: 1, text: "The invoice total was $1,240 and payment is due on March 3. Thanks!",
  ...partial,
});

test("question detection", () => {
  assert.equal(looksLikeQuestion("when is the invoice due?"), true);
  assert.equal(looksLikeQuestion("invoice march"), false);
});

test("extractive answer quotes matching sentences with citations", () => {
  const answer = composeAnswer("when is the invoice payment due?", [source({ fromAddr: "dakota@x.com" })]);
  assert.ok(answer);
  assert.match(answer.text, /\$1,240/);
  assert.equal(answer.citations[0]!.gmailThreadId, "t1");
  // Citation clicks feed search_clicks.from_addr; the address must ride along.
  assert.equal(answer.citations[0]!.fromAddr, "dakota@x.com");
});

test("no confident extract means no answer", () => {
  assert.equal(composeAnswer("what is the wifi password?", [source({})]), null);
  assert.equal(composeAnswer("invoice", [source({ text: "Nothing relevant in this long sentence at all here." })]), null);
});

test("typo correction is bounded", () => {
  assert.equal(levenshtein("invoise", "invoice", 2), 1);
  assert.equal(correctTerm("invoise", ["invoice", "invite", "inside"]), "invoice");
  assert.equal(correctTerm("xyzqq", ["invoice"]), null);
  assert.equal(correctTerm("cat", ["cats"]), null);
});
