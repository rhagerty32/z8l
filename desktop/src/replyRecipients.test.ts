import assert from "node:assert/strict";
import test from "node:test";
import type { Message } from "./types.ts";
import {
  isNoReplyAddress,
  recipientsForSend,
  replyAllFromMessage,
  replyFromMessage,
  replyTargetsAreNoReply,
  visibleThreadParticipants,
} from "./replyRecipients.ts";

const ME = "me@company.com";
const HUBSPOT = "xxxxxxxx@bcc.hubspot.com";

function anchor(overrides: Partial<Message> & Pick<Message, "from">): Message {
  return {
    id: "m1",
    conversationID: "c1",
    sentAt: "2026-01-01T00:00:00Z",
    body: "hi",
    recipientEmails: [],
    attachments: [],
    ...overrides,
  };
}

test("visibleThreadParticipants drops HubSpot logging BCC and self", () => {
  assert.deepEqual(
    visibleThreadParticipants([ME, "a@x.com", HUBSPOT, "b@x.com"], ME),
    ["a@x.com", "b@x.com"],
  );
});

test("reply-all keeps To and Cc from the anchor message headers", () => {
  const message = anchor({
    from: "sender@x.com",
    toEmails: ["sender@x.com", ME, "one@x.com"],
    ccEmails: ["two@x.com", "three@x.com"],
    recipientEmails: ["sender@x.com", ME, "one@x.com", "two@x.com", "three@x.com"],
  });
  assert.deepEqual(replyAllFromMessage(message, ME), {
    to: ["sender@x.com"],
    cc: ["one@x.com", "two@x.com", "three@x.com"],
  });
});

test("reply targets the sender only", () => {
  const message = anchor({
    from: "sender@x.com",
    toEmails: ["one@x.com"],
    ccEmails: ["two@x.com"],
    recipientEmails: ["one@x.com", "two@x.com"],
  });
  assert.deepEqual(replyFromMessage(message, ME), { to: ["sender@x.com"], cc: [] });
});

test("recipientsForSend uses stored To and Cc when the composer was customized", () => {
  assert.deepEqual(
    recipientsForSend({
      participantEmails: [ME, HUBSPOT, "ghost@x.com"],
      selfEmail: ME,
      replyToEmails: ["one@x.com"],
      replyCcEmails: ["two@x.com"],
    }),
    { to: ["one@x.com"], cc: ["two@x.com"] },
  );
});

test("recipientsForSend defaults to reply-all from the anchor message", () => {
  const message = anchor({
    from: "sender@x.com",
    toEmails: ["one@x.com"],
    ccEmails: ["two@x.com"],
    recipientEmails: ["one@x.com", "two@x.com"],
  });
  assert.deepEqual(
    recipientsForSend({
      participantEmails: [ME, "sender@x.com", "one@x.com", "two@x.com", HUBSPOT],
      selfEmail: ME,
      anchorMessage: message,
      replyMode: "replyAll",
    }),
    { to: ["sender@x.com"], cc: ["one@x.com", "two@x.com"] },
  );
});

test("recipientsForSend never promotes HubSpot BCC into To on fallback room split", () => {
  assert.deepEqual(
    recipientsForSend({
      participantEmails: [ME, "a@x.com", HUBSPOT, "b@x.com"],
      selfEmail: ME,
      replyMode: "replyAll",
    }),
    { to: ["a@x.com"], cc: ["b@x.com"] },
  );
});

test("own sent message reply-all preserves original To and Cc lanes", () => {
  const message = anchor({
    from: ME,
    fromSelf: true,
    toEmails: ["one@x.com", "two@x.com"],
    ccEmails: ["three@x.com"],
    recipientEmails: ["one@x.com", "two@x.com", "three@x.com"],
  });
  assert.deepEqual(replyAllFromMessage(message, ME), {
    to: ["one@x.com", "two@x.com"],
    cc: ["three@x.com"],
  });
});

test("a no-reply address cannot take a reply", () => {
  assert.equal(isNoReplyAddress("no-reply@prescientassurance.com"), true);
  assert.equal(isNoReplyAddress("noreply@x.com"), true);
  assert.equal(isNoReplyAddress("googleaistudio-noreply@google.com"), true);
  assert.equal(isNoReplyAddress("no-reply@figma.com"), true);
  assert.equal(isNoReplyAddress("ryan@spotparking.com"), false);
  assert.equal(replyTargetsAreNoReply({ to: ["no-reply@prescientassurance.com"], cc: [] }), true);
  assert.equal(replyTargetsAreNoReply({ to: ["no-reply@figma.com"], cc: [] }), true);
  assert.equal(replyTargetsAreNoReply({ to: ["no-reply@x.com"], cc: ["ryan@x.com"] }), false);
  assert.equal(replyTargetsAreNoReply({ to: [], cc: [] }), false);
});
