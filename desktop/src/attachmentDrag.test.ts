import assert from "node:assert/strict";
import test from "node:test";
import {
  attachmentDragFromEvent,
  beginAttachmentDrag,
  currentAttachmentDrag,
  endAttachmentDrag,
  hasAttachmentDrag,
  receiveSharedAttachmentDrag,
} from "./attachmentDrag.ts";
import type { Attachment, Message } from "./types.ts";

const file: Attachment = {
  id: "file-1",
  filename: "brief.pdf",
  byteCount: 12,
  kind: "file",
};

test("an attachment drag is visible to drop targets and clears on end", () => {
  const types = new Set<string>();
  const data = {
    setData(type: string) {
      types.add(type);
    },
    get types() {
      return types;
    },
    effectAllowed: "none",
  } as unknown as DataTransfer;

  beginAttachmentDrag(data, { file });
  assert.equal(hasAttachmentDrag(data), true);
  assert.equal(currentAttachmentDrag()?.file.filename, "brief.pdf");
  endAttachmentDrag();
  assert.equal(currentAttachmentDrag(), null);
  assert.equal(hasAttachmentDrag(data), false);
});

const message: Message = {
  id: "m1",
  conversationID: "c1",
  from: "a@b.c",
  sentAt: "2026-12-05T00:00:00.000Z",
  body: "",
  recipientEmails: [],
  attachments: [],
};

test("a drag from another window can be dropped without local state", () => {
  receiveSharedAttachmentDrag({ file, message });
  const data = { types: ["text/plain"] } as unknown as DataTransfer;
  const drag = attachmentDragFromEvent(data);
  assert.equal(drag?.file.filename, "brief.pdf");
  assert.equal(drag?.message?.conversationID, "c1");
  receiveSharedAttachmentDrag(null);
  assert.equal(attachmentDragFromEvent(data), null);
});

test("a native file drag still resolves to the attachment being dragged", () => {
  receiveSharedAttachmentDrag({ file, message });
  const data = {
    types: ["Files"],
    getData() {
      return "";
    },
  } as unknown as DataTransfer;
  assert.equal(attachmentDragFromEvent(data)?.file.id, "file-1");
  receiveSharedAttachmentDrag(null);
  assert.equal(attachmentDragFromEvent(data), null);
});

test("the drag payload still identifies the file after local state is cleared", () => {
  const store = new Map<string, string>();
  const data = {
    setData(type: string, value: string) {
      store.set(type, value);
    },
    getData(type: string) {
      return store.get(type) ?? "";
    },
    get types() {
      return store.keys();
    },
    effectAllowed: "none",
  } as unknown as DataTransfer;

  beginAttachmentDrag(data, { file, message });
  endAttachmentDrag();
  const drag = attachmentDragFromEvent(data);
  assert.equal(drag?.file.id, "file-1");
  assert.equal(drag?.message?.conversationID, "c1");
  assert.equal(currentAttachmentDrag(), null);
});
