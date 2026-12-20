import assert from "node:assert/strict";
import test from "node:test";
import { forwardSendAttachments } from "./forwardAttachments.ts";
import type { Attachment } from "./types.ts";

function file(id: string, filename: string): Attachment {
  return {
    id,
    filename,
    byteCount: 12,
    kind: "file",
    mimeType: "application/pdf",
    gmailMessageID: "msg-1",
    gmailAttachmentID: `att-${id}`,
  };
}

test("a forward sends only files added to the draft", () => {
  const draft = [file("draft-1", "notes.pdf")];
  const sent = forwardSendAttachments(draft);
  assert.deepEqual(
    sent.map((item) => item.filename),
    ["notes.pdf"],
  );
  assert.equal(sent[0]?.gmailAttachmentID, "att-draft-1");
  assert.notEqual(sent[0]?.id, "draft-1");
});

test("a forward with no draft files sends no attachments", () => {
  assert.deepEqual(forwardSendAttachments([]), []);
});
