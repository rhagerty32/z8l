import assert from "node:assert/strict";
import test from "node:test";
import { beginAttachmentDrag, endAttachmentDrag } from "./attachmentDrag.ts";
import { attachmentsFromLocalFiles, claimOsFileDrag, classifyThreadDrop, filesFromOsDrop, formatByteSize, isBlockedLocalFile, previewOsDrag, readOsDrop, shouldClaimOsFileDrag } from "./localFileDrop.ts";
import type { Attachment, Message } from "./types.ts";

const file: Attachment = {
  id: "file-1",
  filename: "brief.pdf",
  byteCount: 12,
  kind: "file",
};

const message: Message = {
  id: "m1",
  conversationID: "c1",
  from: "a@b.c",
  sentAt: "2026-12-05T00:00:00.000Z",
  body: "",
  recipientEmails: [],
  attachments: [],
};

function transfer(types: string[]): DataTransfer {
  return {
    types,
    getData() {
      return "";
    },
  } as unknown as DataTransfer;
}

test("a drag preview counts file items and does not open them", () => {
  assert.equal(isBlockedLocalFile({ name: "setup.exe" }), true);
  assert.equal(isBlockedLocalFile({ name: "notes.pdf" }), false);
  assert.equal(formatByteSize(4.2 * 1024 * 1024), "4.2 MB");
  let opened = false;
  const preview = previewOsDrag({
    items: [
      { kind: "file", getAsFile: () => { opened = true; return new File(["a"], "notes.pdf"); } },
      { kind: "file", webkitGetAsEntry: () => { opened = true; return { isDirectory: true, name: "Photos" }; } },
    ],
  });
  assert.equal(opened, false);
  assert.equal(preview.blocked, false);
  assert.equal(preview.count, 2);
});

test("an empty Finder type list is still claimed, and a text drag is not", () => {
  assert.equal(shouldClaimOsFileDrag(transfer(["Files"])), true);
  assert.equal(shouldClaimOsFileDrag(transfer([])), true);
  assert.equal(shouldClaimOsFileDrag(transfer(["text/plain"])), false);
  const event = {
    type: "dragover",
    dataTransfer: { types: ["Files"], dropEffect: "none" } as unknown as DataTransfer,
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
  };
  claimOsFileDrag(event);
  assert.equal(event.prevented, true);
  assert.equal(event.dataTransfer.dropEffect, "copy");
});

test("a Finder file drag is a file drop, and a message attachment is not", () => {
  assert.equal(classifyThreadDrop(transfer(["Files"]), "c1"), "file");
  assert.equal(classifyThreadDrop(transfer([]), "c1"), "file");
  assert.equal(classifyThreadDrop(transfer(["text/uri-list", "Files"]), "c1"), "file");
  assert.equal(classifyThreadDrop(transfer(["text/plain"]), "c1"), null);
  assert.equal(classifyThreadDrop(null, "c1"), null);
});

test("dragging a message file onto its own thread is refused, and onto another thread it stays an attachment", () => {
  const data = transfer(["Files", "application/x-z8l-attachment"]);
  beginAttachmentDrag(data, { file, message });
  try {
    assert.equal(classifyThreadDrop(data, "c1"), "reject");
    assert.equal(classifyThreadDrop(transfer(["Files"]), "c2"), "attachment");
  } finally {
    endAttachmentDrag();
  }
  assert.equal(classifyThreadDrop(transfer(["Files"]), "c1"), "file");
});

test("a folder in the drop is skipped and loose files are kept", () => {
  const notes = new File(["hi"], "notes.txt", { type: "text/plain" });
  const dropped = filesFromOsDrop({
    files: [notes],
    items: [
      {
        kind: "file",
        webkitGetAsEntry: () => ({ isDirectory: true }),
        getAsFile: () => new File([], "Photos"),
      },
      {
        kind: "file",
        webkitGetAsEntry: () => null,
        getAsFile: () => notes,
      },
      { kind: "string" },
    ],
  });
  assert.deepEqual(dropped.map((item) => item.name), ["notes.txt"]);
  assert.equal(readOsDrop({
    items: [{ kind: "file", webkitGetAsEntry: () => ({ isDirectory: true, name: "Photos" }) }],
  }).refusal, "folder");
  assert.equal(readOsDrop({
    files: [new File(["x"], "setup.exe")],
  }).refusal, "program");
});

test("when the drop has no items, the file list is used", () => {
  const notes = new File(["hi"], "notes.txt", { type: "text/plain" });
  assert.deepEqual(filesFromOsDrop({ files: [notes] }).map((item) => item.name), ["notes.txt"]);
});

test("a local file becomes a draft attachment", async () => {
  if (typeof globalThis.FileReader === "undefined") {
    class Reader {
      result: string | null = null;
      error: Error | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL(blob: Blob) {
        void blob.arrayBuffer().then(
          (buffer) => {
            const bytes = new Uint8Array(buffer);
            let binary = "";
            for (let i = 0; i < bytes.length; i += 0x8000) {
              binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            }
            this.result = `data:${blob.type || "application/octet-stream"};base64,${btoa(binary)}`;
            this.onload?.();
          },
          (error: unknown) => {
            this.error = error instanceof Error ? error : new Error("Could not read file");
            this.onerror?.();
          },
        );
      }
    }
    Object.assign(globalThis, { FileReader: Reader });
  }
  const notes = new File(["hi"], "notes.txt", { type: "text/plain" });
  const shot = new File([new Uint8Array([1, 2, 3])], "shot.png", { type: "image/png" });
  const { added } = await attachmentsFromLocalFiles([notes, shot]);
  assert.equal(added.length, 2);
  assert.equal(added[0]?.filename, "notes.txt");
  assert.equal(added[0]?.kind, "file");
  assert.equal(added[0]?.mimeType, "text/plain");
  assert.equal(added[0]?.byteCount, 2);
  assert.match(added[0]?.dataURL ?? "", /^data:text\/plain/);
  assert.equal(added[1]?.kind, "image");
  assert.match(added[1]?.dataURL ?? "", /^data:image\/png/);
});
