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
  // Behind Settings the drag is refused: not-allowed cursor, no drop.
  claimOsFileDrag(event, true);
  assert.equal(event.dataTransfer.dropEffect, "none");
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

test("drag feedback targets: rows and thread pane own their feedback, elsewhere is window", async () => {
  const { osDragTarget } = await import("./localFileDrop.ts");
  assert.deepEqual(osDragTarget(null), { overThread: false, overRow: false, overList: false, overSidebar: false, rowSender: "", rowId: "", rowSubject: "" });
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
  // Message iframes must not swallow a Finder drag.
  assert.match(css, /html\[data-os-file-drag="1"\] iframe \{[^}]*pointer-events: none/);
  // OS files highlight the target row/pin, with a label chip.
  assert.match(css, /\.conv-row\.is-file-drop/);
  assert.match(css, /\.pin-cell\.is-file-drop/);
  assert.match(css, /content: "\\2713  Drop to attach"/);
  // Window-wide washed overlay for the can-drop / can't-drop family.
  assert.match(css, /\.os-file-drag-overlay \{[^}]*position: fixed/);
  assert.match(css, /\.os-file-drag-overlay \{[^}]*pointer-events: none/);
  assert.match(css, /\.os-file-drag-scrim \{[^}]*backdrop-filter: blur/);
  // The thread list is cut out of the wash: faint tint, no blur, so rows
  // stay readable while aiming for a drop target.
  assert.match(css, /\.os-file-drag-list-tint \{[^}]*background: color-mix\(in srgb, var\(--bg-elev\) 10%/);
  assert.doesNotMatch(css, /\.os-file-drag-list-tint \{[^}]*backdrop-filter/);
  assert.match(css, /\.os-file-drag-overlay\.is-blocked \{[^}]*cursor: not-allowed/);
  assert.match(css, /\.os-file-drag-overlay\.is-leaving \.os-file-drag-scrim/);
  assert.match(css, /\.drop-art-card\.is-doc/);
  assert.match(css, /\.drop-art-badge\.is-ok/);
  assert.match(css, /\.drop-art-badge\.is-no/);
  // Split halves: the cold half dims, crossing the seam swaps in 160ms.
  assert.match(css, /\.attach-drop-half:not\(\.is-hot\) > \* \{[^}]*opacity: 0\.62/);
  assert.match(css, /\.attach-drop-half \{[^}]*transition:[^}]*160ms/);
  const overlay = readFileSync(new URL("./components/OsFileDragOverlay.tsx", import.meta.url), "utf8");
  assert.match(overlay, /Can't drop here/);
  assert.match(overlay, /Close Settings to attach this file to a message/);
  assert.match(overlay, /Attach to \$\{sender\}/);
  assert.match(overlay, /Drop to start a new message/);
  assert.match(overlay, /querySelector<HTMLElement>\("\.list-pane"\)/);
  assert.match(overlay, /clipPath: scrimClipPath\(\s*listRect,/);
  // The main sidebar is cut out of the wash while aiming at the list.
  assert.match(overlay, /data-slot="sidebar-container"/);
  assert.match(overlay, /shownDrag\.overList \|\| shownDrag\.overSidebar/);
  // Headline shift rides a variable the entrance animation shares, so it
  // starts at its final x instead of snapping when the scale-in ends.
  assert.match(css, /--os-drag-stage-x: min\(14vw, 180px\)/);
  assert.match(css, /@keyframes drop-stage-in \{[^}]*translateX\(var\(--os-drag-stage-x/);
  const list = readFileSync(new URL("./components/ConversationList.tsx", import.meta.url), "utf8");
  assert.match(list, /attachDrop\.file && osRowHot \? \(attachDrop\.invalid \? "is-file-drop is-invalid" : "is-file-drop"\)/);
  const drop = readFileSync(new URL("./attachmentDrop.ts", import.meta.url), "utf8");
  // Parked drag with no related target stays over the pane (geometry check).
  assert.match(drop, /x >= rect\.left && x <= rect\.right/);
  // Unclaimed drops: settings is a silent no-op (no toast), nothing-open starts a message.
  assert.doesNotMatch(drop, /Close Settings to attach that file/);
  assert.match(drop, /beginCompose\(\)/);
});
