import assert from "node:assert/strict";
import test from "node:test";
import { GmailAPIClient } from "./gmailApi.js";
import { mapThreads } from "./gmailMap.js";
import { mergeMessages } from "./messageMerge.js";
import { threadsNeedingFiles } from "./olderMail.js";
import type { Message } from "./types.js";

// Attachment search (#34 follow-up). List sync stores threads as metadata: headers and a snippet, no
// parts. Those threads must still yield their files once the file search fetches them with part names.

const ME = "me@example.com";
const headers = [
  { name: "From", value: "Kara Whitfield <kara@canyonrow.com>" },
  { name: "To", value: ME },
  { name: "Subject", value: "Your 2025 lease, signed" },
];

/** What threads.get format=metadata returns for a message with a PDF: no parts at all. */
function metadataThread() {
  return {
    id: "t-lease",
    messages: [
      { id: "m1", threadId: "t-lease", labelIds: ["INBOX"], snippet: "Signed copy attached.", internalDate: "1733781720000", payload: { mimeType: "multipart/mixed", headers } },
    ],
  };
}

/** The same thread from the "files" fetch: part names, types and attachment ids, never the bytes. */
function filesThread() {
  return {
    id: "t-lease",
    messages: [
      {
        id: "m1",
        threadId: "t-lease",
        labelIds: ["INBOX"],
        snippet: "Signed copy attached.",
        internalDate: "1733781720000",
        payload: {
          partId: "",
          mimeType: "multipart/mixed",
          headers,
          body: { size: 0 },
          parts: [
            {
              partId: "0",
              mimeType: "multipart/related",
              body: { size: 0 },
              parts: [
                { partId: "0.0", mimeType: "text/html", filename: "", body: { size: 120 } },
                {
                  partId: "0.1",
                  mimeType: "image/png",
                  filename: "logo.png",
                  headers: [{ name: "Content-ID", value: "<logo@x>" }, { name: "Content-Disposition", value: "inline" }],
                  body: { attachmentId: "ANGjdInline", size: 900 },
                },
              ],
            },
            {
              partId: "1",
              mimeType: "application/pdf",
              filename: "Lease-2025-Unit-4B-signed.pdf",
              headers: [{ name: "Content-Disposition", value: 'attachment; filename="Lease-2025-Unit-4B-signed.pdf"' }],
              body: { attachmentId: "ANGjdPdf", size: 411648 },
            },
          ],
        },
      },
    ],
  };
}

const messagesOf = (thread: unknown) => Object.values(mapThreads([thread as never], ME, true).messages)[0]!;

test("a metadata-only thread has no files, so it is what the file search must fill in", () => {
  const [message] = messagesOf(metadataThread());
  assert.equal(message!.isPartial, true);
  assert.deepEqual(message!.attachments, []);
});

test("the files fetch maps a partial message with its real attachments, inline images left out", () => {
  const [message] = messagesOf(filesThread());
  assert.equal(message!.isPartial, true);
  assert.equal(message!.body, "Signed copy attached.");
  assert.deepEqual(
    message!.attachments.map((file) => [file.filename, file.mimeType, file.byteCount, file.gmailAttachmentID, file.gmailMessageID]),
    [["Lease-2025-Unit-4B-signed.pdf", "application/pdf", 411648, "ANGjdPdf", "m1"]],
  );
});

test("thread(id, 'files') asks for part names and attachment ids only, never body data", async () => {
  const seen: URL[] = [];
  const client = new GmailAPIClient("token", {
    fetchImpl: (async (input: string | URL | Request) => {
      seen.push(new URL(String(input)));
      return new Response(JSON.stringify(filesThread()), { status: 200 });
    }) as typeof fetch,
  });
  await client.thread("t-lease", "files");
  const url = seen[0]!;
  assert.equal(url.pathname, "/gmail/v1/users/me/threads/t-lease");
  assert.equal(url.searchParams.get("format"), "full");
  const fields = url.searchParams.get("fields") ?? "";
  assert.match(fields, /parts\(partId,mimeType,filename,headers,body\(attachmentId,size\)/);
  assert.match(fields, /snippet/);
  assert.doesNotMatch(fields, /data/);
});

test("a later metadata sync keeps the file list the search found; a full load still wins", () => {
  const [withFiles] = messagesOf(filesThread());
  const [metadata] = messagesOf(metadataThread());
  assert.equal(withFiles!.id, metadata!.id);
  for (const replace of [false, true]) {
    const merged = mergeMessages([withFiles!], [metadata!], replace);
    assert.equal(merged[0]!.attachments.length, 1, `replace=${replace}`);
    assert.equal(merged[0]!.attachments[0]!.filename, "Lease-2025-Unit-4B-signed.pdf");
  }
  const full: Message = { ...withFiles!, isPartial: false, body: "Signed copy attached. Thanks!", attachments: [{ ...withFiles!.attachments[0]!, id: "full-att" }] };
  assert.equal(mergeMessages([withFiles!], [full], true)[0]!.attachments[0]!.id, "full-att");
});

test("a text-first refetch keeps HTML whose images already resolved", () => {
  const prev: Message = {
    id: "m1",
    conversationID: "c1",
    from: "ana@example.com",
    sentAt: "2026-12-10T21:35:00.000Z",
    body: "Could you help me with this?",
    recipientEmails: ["me@example.com"],
    attachments: [],
    isPartial: false,
    htmlBody: '<p>Could you help me with this?</p><img src="z8l-blob://local/abc.png">',
    rawHtmlBody: '<p>Could you help me with this?</p><img src="z8l-blob://local/abc.png">',
  };
  const textFirst: Message = {
    ...prev,
    htmlBody: '<p>Could you help me with this?</p><img src="cid:a399c97f-2809-40c5-b801-ed2ea3ce9654">',
    rawHtmlBody: '<p>Could you help me with this?</p><img src="cid:a399c97f-2809-40c5-b801-ed2ea3ce9654">',
  };
  const kept = mergeMessages([prev], [textFirst], true)[0]!;
  assert.match(kept.htmlBody ?? "", /z8l-blob:\/\/local\/abc\.png/);
  assert.match(kept.rawHtmlBody ?? "", /z8l-blob:\/\/local\/abc\.png/);
  const resolved: Message = {
    ...prev,
    htmlBody: '<p>Could you help me with this?</p><img src="z8l-blob://local/def.png">',
    rawHtmlBody: '<p>Could you help me with this?</p><img src="z8l-blob://local/def.png">',
  };
  assert.match(mergeMessages([prev], [resolved], true)[0]!.htmlBody ?? "", /z8l-blob:\/\/local\/def\.png/);
});

test("threadsNeedingFiles: new threads and cached partial ones, not full ones or ones already fetched", () => {
  const cache = {
    conversations: [
      { id: "c-partial", gmailThreadID: "t-partial" },
      { id: "c-full", gmailThreadID: "t-full" },
      { id: "c-done", gmailThreadID: "t-done" },
    ],
    messages: {
      "c-partial": [{ isPartial: true }, { isPartial: false }],
      "c-full": [{ isPartial: false }],
      "c-done": [{ isPartial: true }],
    },
  };
  assert.deepEqual(
    threadsNeedingFiles(cache, ["t-new", "t-partial", "t-full", "t-done", "t-new"], new Set(["t-done"])),
    ["t-new", "t-partial"],
  );
});
