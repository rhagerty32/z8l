import assert from "node:assert/strict";
import test from "node:test";
import {
  composeDraftById,
  forgetComposeDraft,
  isComposeDraftId,
  OPEN_COMPOSE_LOCAL_ID,
  overlayComposeDrafts,
  saveComposeDraft,
} from "./composeDrafts.ts";

test("a saved new message comes back as a draft and stays out while it is open", () => {
  const id = "local-draft:test";
  saveComposeDraft(
    id,
    {
      to: "",
      toEmails: [],
      cc: [],
      bcc: [],
      subject: "Fwd: notes",
      body: "<p>test</p>",
      attachments: [{ id: "file", filename: "notes.pdf", byteCount: 12, kind: "file" }],
    },
    "2026-12-05T20:00:00.000Z",
  );

  const parked = overlayComposeDrafts([], {}, "me@example.com", null);
  assert.equal(parked.conversations.length, 1);
  assert.equal(parked.conversations[0]?.mailbox, "drafts");
  assert.equal(parked.conversations[0]?.subject, "Fwd: notes");
  assert.equal(parked.messages[id]?.[0]?.body, "<p>test</p>");
  assert.equal(parked.messages[id]?.[0]?.attachments.length, 1);

  const hidden = overlayComposeDrafts([], {}, "me@example.com", id);
  assert.equal(hidden.conversations.length, 0);
  assert.equal(composeDraftById(id)?.compose.subject, "Fwd: notes");

  forgetComposeDraft(id);
  assert.equal(composeDraftById(id), undefined);
});

test("a deleted parked draft stays gone: the snapshot overlay can't bring it back", () => {
  const id = "local-draft:deleted";
  saveComposeDraft(id, { to: "a@example.com", toEmails: ["a@example.com"], cc: [], bcc: [], subject: "Bye", body: "x", attachments: [] });
  assert.equal(overlayComposeDrafts([], {}, "me@example.com", null).conversations.length, 1);
  forgetComposeDraft(id);
  const after = overlayComposeDrafts([], {}, "me@example.com", null);
  assert.equal(after.conversations.length, 0);
  assert.equal(after.messages[id], undefined);
});

test("only local-draft ids are treated as parked drafts", () => {
  assert.equal(isComposeDraftId("local-draft:abc"), true);
  assert.equal(isComposeDraftId("18c2f0a1b2c3d4e5"), false);
});

test("the live open compose id stays local and can hide from the list", () => {
  assert.equal(isComposeDraftId(OPEN_COMPOSE_LOCAL_ID), true);
  saveComposeDraft(OPEN_COMPOSE_LOCAL_ID, {
    to: "",
    toEmails: [],
    cc: [],
    bcc: [],
    subject: "Now",
    body: "<p>typed</p>",
    attachments: [],
  });
  assert.equal(overlayComposeDrafts([], {}, "me@example.com", OPEN_COMPOSE_LOCAL_ID).conversations.length, 0);
  assert.equal(composeDraftById(OPEN_COMPOSE_LOCAL_ID)?.compose.body, "<p>typed</p>");
  forgetComposeDraft(OPEN_COMPOSE_LOCAL_ID);
});
