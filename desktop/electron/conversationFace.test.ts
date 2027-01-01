import assert from "node:assert/strict";
import test from "node:test";
import { messageFace, withMessageFace } from "./conversationFace.js";
import type { Conversation, Message } from "./types.js";

function message(partial: Partial<Message> & Pick<Message, "id" | "body">): Message {
  return {
    conversationID: "c",
    from: "a@b.co",
    sentAt: "2026-01-01T00:00:00.000Z",
    recipientEmails: [],
    attachments: [],
    ...partial,
  };
}

const conversation: Conversation = {
  id: "c",
  accountID: "me@b.co",
  mailbox: "inbox",
  inboxTab: "primary",
  subject: "Hi",
  participantEmails: ["a@b.co"],
  lastMessageAt: "2026-01-02T00:00:00.000Z",
  unread: false,
  localTitle: null,
  pinnedAt: null,
};

test("message face keeps a short preview and the queued send", () => {
  const face = messageFace([
    message({ id: "1", body: "older" }),
    message({
      id: "2",
      body: `  ${"word ".repeat(80)}`,
      from: "late@b.co",
      scheduledAt: "2026-02-01T00:00:00.000Z",
      attachments: [{ id: "a", filename: "a.pdf", mimeType: "application/pdf", byteCount: 1, kind: "file" }],
    }),
  ]);
  assert.equal(face.messageCount, 2);
  assert.equal(face.attachmentCount, 1);
  assert.equal(face.lastFrom, "late@b.co");
  assert.equal(face.lastFromName, undefined);
  assert.equal(face.hasScheduled, true);
  assert.equal(face.scheduledAt, "2026-02-01T00:00:00.000Z");
  assert.ok(face.preview.endsWith("…"));
  assert.ok(face.preview.length <= 180);
});

test("a reaction preview quotes the message and drops the channel", () => {
  const face = messageFace([
    message({ id: "1", body: "This is another test", rfcMessageID: "<target@x>" }),
    message({
      id: "2",
      body: "😃\n\nRyan Hagerty reacted via Gmail",
      from: "ryan@b.co",
      reaction: { emoji: "😃", to: "<target@x>" },
    }),
  ]);
  assert.equal(face.preview, "😃 “This is another test”");
  assert.equal(face.lastFrom, "ryan@b.co");
});

test("a signature thread stores the real pie and a snippet does not wipe it", () => {
  const subject = 'eSignature request for "Hyatt House Order Form MSA.docx - 12/16/26, 12:35 PM"';
  const link = '<a href="https://drive.google.com/file/d/FILE1/view">Open</a>';
  const thread = withMessageFace({ ...conversation, subject }, [
    message({
      id: "request",
      sentAt: "2026-12-16T19:35:00.000Z",
      from: "esignature-noreply@google.com",
      body: "New eSignature request You requested an eSignature on this document",
      htmlBody: `<p>New eSignature request</p><div aria-label="Cooper Young (cooper@spotparking.com) signature pending"></div><div aria-label="jgatt@evolutionpgs.com signature pending"></div>${link}`,
    }),
    message({
      id: "done",
      sentAt: "2026-12-16T20:42:00.000Z",
      from: "esignature-noreply@google.com",
      body: "eSignature completed Cooper Young has completed the eSignature request on this document",
      htmlBody: `<p>eSignature completed</p><div aria-label="Cooper Young (cooper@spotparking.com) signed"></div><div aria-label="jgatt@evolutionpgs.com signed"></div>${link}`,
    }),
  ]);
  assert.equal(thread.esign?.label, "2 of 2");
  assert.equal(thread.esign?.signed, 2);
  assert.equal(thread.esign?.total, 2);
  assert.equal(thread.esign?.through, "done");
  const culled = withMessageFace(thread, [
    message({
      id: "request",
      sentAt: "2026-12-16T19:35:00.000Z",
      from: "esignature-noreply@google.com",
      body: "New eSignature request",
      isPartial: true,
    }),
    message({
      id: "done",
      sentAt: "2026-12-16T20:42:00.000Z",
      from: "esignature-noreply@google.com",
      body: "Cooper Young signed. This request is complete.",
      isPartial: true,
    }),
  ]);
  assert.equal(culled.esign?.label, "2 of 2");
  assert.equal(culled.esign?.through, "done");
});

test("message face keeps the last From-header name for shared senders", () => {
  const face = messageFace([
    message({ id: "1", body: "older", from: "no-reply@zoom.us", fromName: "ClickHouse Learning Team" }),
    message({
      id: "2",
      body: "Thank you for registering.",
      from: "no-reply@zoom.us",
      fromName: "HubSpot Academy Onboarding",
    }),
  ]);
  assert.equal(face.lastFrom, "no-reply@zoom.us");
  assert.equal(face.lastFromName, "HubSpot Academy Onboarding");
  const stamped = withMessageFace(conversation, [
    message({
      id: "2",
      body: "Thank you for registering.",
      from: "no-reply@zoom.us",
      fromName: "HubSpot Academy Onboarding",
    }),
  ]);
  assert.equal(stamped.lastFromName, "HubSpot Academy Onboarding");
});

test("a snippet does not wipe a stored last From name", () => {
  const full = withMessageFace(conversation, [
    message({
      id: "1",
      body: "Thanks for registering.",
      from: "no-reply@zoom.us",
      fromName: "HubSpot Academy Onboarding",
    }),
  ]);
  assert.equal(full.lastFromName, "HubSpot Academy Onboarding");
  const snippet = withMessageFace(full, [
    message({ id: "1", body: "Thanks for registering.", from: "no-reply@zoom.us", isPartial: true }),
  ]);
  assert.equal(snippet.lastFromName, "HubSpot Academy Onboarding");
});

test("withMessageFace keeps the same object when nothing changed", () => {
  const once = withMessageFace(conversation, [message({ id: "1", body: "Hello" })]);
  const twice = withMessageFace(once, [message({ id: "1", body: "Hello" })]);
  assert.equal(twice, once);
  assert.equal(once.preview, "Hello");
  assert.equal(once.messageCount, 1);
});

test("message face stamps durable inbound id and count, ignoring own sends and drafts", () => {
  const face = messageFace([
    message({ id: "1", body: "hi", gmailMessageID: "m1" }),
    message({ id: "2", body: "me", gmailMessageID: "m-self", fromSelf: true }),
    message({ id: "3", body: "draft", gmailMessageID: "m-draft", isDraft: true }),
    message({ id: "4", body: "reply", gmailMessageID: "m-new" }),
  ]);
  assert.equal(face.inboundCount, 2);
  assert.equal(face.latestInboundMessageID, "m-new");
  const stamped = withMessageFace(conversation, [
    message({ id: "1", body: "hi", gmailMessageID: "m1" }),
    message({ id: "4", body: "reply", gmailMessageID: "m-new" }),
  ]);
  assert.equal(stamped.inboundCount, 2);
  assert.equal(stamped.latestInboundMessageID, "m-new");
});

test("face stamps the newest real sender, skipping drafts, queued sends and reactions", () => {
  const face = messageFace([
    message({ id: "1", body: "question", from: "dean@b.co" }),
    message({ id: "2", body: "answer", from: "ryan@alias.co", fromSelf: true }),
    message({ id: "3", body: "draft", from: "ryan@b.co", isDraft: true }),
    message({ id: "4", body: "queued", from: "ryan@b.co", isDraft: true, scheduledAt: "2027-01-02T00:00:00.000Z", scheduleId: "s1" }),
    message({ id: "5", body: "👍", from: "dean@b.co", reaction: { emoji: "👍", to: "<x>" } }),
  ]);
  assert.equal(face.lastRealFrom, "ryan@alias.co");
  assert.equal(face.lastRealFromSelf, true);

  const inbound = messageFace([
    message({ id: "1", body: "answer", from: "ryan@b.co", fromSelf: true }),
    message({ id: "2", body: "reply", from: "dean@b.co" }),
    message({ id: "3", body: "draft", from: "ryan@b.co", isDraft: true }),
  ]);
  assert.equal(inbound.lastRealFrom, "dean@b.co");
  assert.equal(inbound.lastRealFromSelf, false);

  const draftOnly = messageFace([message({ id: "1", body: "draft", from: "ryan@b.co", isDraft: true })]);
  assert.equal(draftOnly.lastRealFrom, "");
  assert.equal(draftOnly.lastRealFromSelf, false);

  const stamped = withMessageFace(conversation, [
    message({ id: "1", body: "answer", from: "ryan@alias.co", fromSelf: true }),
  ]);
  assert.equal(stamped.lastRealFrom, "ryan@alias.co");
  assert.equal(stamped.lastRealFromSelf, true);
  // A re-stamp with a newer inbound message clears the self flag.
  const cleared = withMessageFace(stamped, [
    message({ id: "1", body: "answer", from: "ryan@alias.co", fromSelf: true }),
    message({ id: "2", body: "reply", from: "dean@b.co" }),
  ]);
  assert.equal(cleared.lastRealFrom, "dean@b.co");
  assert.equal(cleared.lastRealFromSelf, undefined);
});
