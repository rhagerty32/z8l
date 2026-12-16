import assert from "node:assert/strict";
import test from "node:test";
import { belongsInSentBox } from "./sentList.ts";

const self = new Set(["me@example.com"]);

test("a reply that is still in the inbox belongs in Sent", () => {
  assert.equal(
    belongsInSentBox(
      { mailbox: "inbox" },
      [
        { from: "ada@example.com", isDraft: false },
        { from: "me@example.com", isDraft: false },
      ],
      self,
    ),
    true,
  );
});

test("an alias send belongs in Sent, and a draft or a trashed thread does not", () => {
  assert.equal(belongsInSentBox({ mailbox: "inbox" }, [{ from: "alias@example.com", fromSelf: true }], self), true);
  assert.equal(belongsInSentBox({ mailbox: "inbox" }, [{ from: "me@example.com", isDraft: true }], self), false);
  assert.equal(
    belongsInSentBox({ mailbox: "inbox" }, [{ from: "me@example.com", scheduledAt: "2026-01-01T00:00:00.000Z" }], self),
    false,
  );
  assert.equal(belongsInSentBox({ mailbox: "trash" }, [{ from: "me@example.com" }], self), false);
  assert.equal(belongsInSentBox({ mailbox: "sent", forwardParentID: "parent" }, [], self), false);
});
