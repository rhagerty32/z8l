import assert from "node:assert/strict";
import test from "node:test";
import {
  commitPendingRecipients,
  pendingRecipientQuery,
  registerRecipientCommit,
} from "./recipientCommit.ts";

test("commitPendingRecipients runs every registered field", () => {
  const seen: string[] = [];
  const stopTo = registerRecipientCommit(() => {
    seen.push("to");
  });
  const stopCc = registerRecipientCommit(() => {
    seen.push("cc");
  });
  commitPendingRecipients();
  stopTo();
  stopCc();
  commitPendingRecipients();
  assert.deepEqual(seen, ["to", "cc"]);
});

test("pendingRecipientQuery reads the typed lane value", () => {
  const root = {
    querySelector(selector: string) {
      if (selector === '[data-recipient-key="to"]') return { value: "  ada@example.com " };
      return null;
    },
  } as unknown as ParentNode;
  assert.equal(pendingRecipientQuery("to", root), "ada@example.com");
  assert.equal(pendingRecipientQuery("cc", root), "");
});
