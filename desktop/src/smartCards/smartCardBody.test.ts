import assert from "node:assert/strict";
import test from "node:test";
import { extractedDocumentCard, smartCardBlocksRichLayout, smartCardBodyPlan } from "./smartCardBody.ts";

test("extracted receipt and bill cards do not block a designed HTML card", () => {
  assert.equal(extractedDocumentCard({ kind: "receipt" }), true);
  assert.equal(extractedDocumentCard({ kind: "bill" }), true);
  assert.equal(extractedDocumentCard({ kind: "travel" }), true);
  assert.equal(extractedDocumentCard({ kind: "github" }), false);
  assert.equal(smartCardBlocksRichLayout({ stored: { kind: "receipt" }, live: { kind: "receipt" } }), false);
  assert.equal(smartCardBlocksRichLayout({ stored: { kind: "github" } }), true);
  assert.equal(smartCardBlocksRichLayout({ live: { kind: "notes" } }), true);
  assert.equal(smartCardBlocksRichLayout({}), false);
});

test("an extracted receipt card still hides the vendor template until rich layout wins", () => {
  const plan = smartCardBodyPlan({
    smartCard: {
      kind: "receipt",
      confidence: "high",
      display: "card",
      state: "extracted",
      monogram: { initials: "EX", name: "ExampleCo", typeLabel: "Receipt" },
      amount: "$42.00",
      paidLabel: "Paid",
      when: "Jan 2, 2026",
      lines: ["Cloud credits · $42.00"],
    },
    body: "Receipt from ExampleCo $42.00",
  });
  assert.equal(plan.card, "show");
  assert.equal(plan.plainOnly, true);
});
