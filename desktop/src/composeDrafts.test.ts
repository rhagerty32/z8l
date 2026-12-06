import assert from "node:assert/strict";
import test from "node:test";
import {
  composeDraftById,
  forgetComposeDraft,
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
