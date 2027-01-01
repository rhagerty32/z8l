import assert from "node:assert/strict";
import test from "node:test";
import type { CrmEmail } from "./desktopApi.ts";
import {
  cleanSubject,
  dedupeCrmEmails,
  groupCrmEmailThreads,
  normalizeSubject,
} from "./hubspotThreads.ts";

let seq = 0;
function email(partial: Partial<CrmEmail>): CrmEmail {
  seq += 1;
  return {
    source: "hubspot",
    id: `e${seq}`,
    subject: "",
    text: `body ${seq}`,
    html: "",
    direction: "",
    from: "",
    to: [],
    cc: [],
    timestamp: seq * 86_400_000,
    redacted: false,
    attachmentCount: 0,
    ...partial,
  };
}

const RFQ =
  "Request for Quote: Parking Access and Contract System Replacement (11593.2449730.BW-20270103) K Minnesota";

test("cleanSubject strips stacked reply/forward prefixes and tags", () => {
  assert.equal(cleanSubject(`Re: ${RFQ}`), RFQ);
  assert.equal(cleanSubject("RE: Fwd: [EXTERNAL] Re[2]: Pricing"), "Pricing");
  assert.equal(cleanSubject("Re:Re:Hello"), "Hello");
  assert.equal(normalizeSubject("  Re:  Pricing   Update. "), "pricing update");
});

test("RFQ chain folds into one thread despite drifting participants", () => {
  const threads = groupCrmEmailThreads([
    email({
      subject: RFQ,
      from: "info@eastlanebay.com",
      to: ["trystan@spotparking.com"],
      timestamp: 1_000,
    }),
    email({
      subject: `Re: ${RFQ}`,
      from: "trystan@spotparking.com",
      to: ["info@eastlanebay.com"],
      cc: ["ryan@spotparking.com"],
      timestamp: 2_000,
    }),
    email({
      subject: `Re: ${RFQ}`,
      from: "buyer@umn.edu",
      to: ["ryan@spotparking.com", "trystan@spotparking.com"],
      timestamp: 3_000,
    }),
    email({
      subject: `Re: ${RFQ}`,
      from: "ryan@spotparking.com",
      to: ["buyer@umn.edu"],
      cc: ["info@eastlanebay.com"],
      timestamp: 4_000,
    }),
  ]);
  assert.equal(threads.length, 1);
  assert.equal(threads[0]!.subject, RFQ);
  assert.equal(threads[0]!.messages.length, 4);
  assert.deepEqual(
    threads[0]!.messages.map((m) => m.timestamp),
    [1_000, 2_000, 3_000, 4_000],
  );
});

test("duplicate engagements dedupe by Message-ID and by BCC/sync copy", () => {
  const original = email({
    subject: `Re: ${RFQ}`,
    from: "trystan@spotparking.com",
    to: ["info@eastlanebay.com"],
    text: "Quote attached — pricing holds through the end of the month.",
    timestamp: 10_000,
    messageId: "<abc@mail>",
  });
  const sameMessageId = email({
    ...original,
    id: "dup1",
    html: "<p>Quote attached — pricing holds through the end of the month.</p>",
    attachmentCount: 1,
  });
  const bccCopy = email({
    subject: `Re: ${RFQ}`,
    from: "trystan@spotparking.com",
    to: ["info@eastlanebay.com"],
    text: "Quote attached — pricing holds through the end of the month.",
    timestamp: 10_000 + 45_000, // sync copy lands 45s later, no Message-ID
  });
  const { emails, duplicateIds } = dedupeCrmEmails([original, sameMessageId, bccCopy]);
  assert.equal(emails.length, 1);
  assert.equal(duplicateIds.size, 2);
  // Richest copy (HTML + attachment) is the one kept.
  assert.equal(emails[0]!.id, "dup1");

  const threads = groupCrmEmailThreads([original, sameMessageId, bccCopy]);
  assert.equal(threads.length, 1);
  assert.equal(threads[0]!.messages.length, 1);
  assert.equal(threads[0]!.duplicateCount, 2);
});

test("same subject and sender with different bodies are not duplicates", () => {
  const { emails } = dedupeCrmEmails([
    email({ subject: "Pricing", from: "a@x.com", text: "first", timestamp: 1_000 }),
    email({ subject: "Re: Pricing", from: "a@x.com", text: "second", timestamp: 2_000 }),
  ]);
  assert.equal(emails.length, 2);
});

test("header links group even when the subject changed", () => {
  const threads = groupCrmEmailThreads([
    email({
      subject: "Pilot lots",
      from: "maya@northline.co",
      to: ["ryan@spotparking.com"],
      messageId: "<m1@northline.co>",
      timestamp: 1_000,
    }),
    email({
      subject: "Re: Pilot lots — updated counts attached",
      from: "ryan@spotparking.com",
      to: ["maya@northline.co"],
      messageId: "<m2@spotparking.com>",
      inReplyTo: "<m1@northline.co>",
      references: ["<m1@northline.co>"],
      timestamp: 2_000,
    }),
    email({
      subject: "Unrelated",
      from: "sam@other.co",
      to: ["ryan@spotparking.com"],
      timestamp: 3_000,
    }),
  ]);
  assert.equal(threads.length, 2);
  const pilot = threads.find((thread) => thread.messages.length === 2);
  assert.ok(pilot);
  assert.equal(pilot.subject, "Pilot lots");
});

test("generic subject shared only through the mailbox owner stays separate", () => {
  const threads = groupCrmEmailThreads([
    email({ subject: "Pricing", from: "a@alpha.com", to: ["ryan@spotparking.com"], timestamp: 1_000 }),
    email({ subject: "Re: Pricing", from: "ryan@spotparking.com", to: ["a@alpha.com"], timestamp: 2_000 }),
    email({ subject: "Pricing", from: "b@beta.com", to: ["ryan@spotparking.com"], timestamp: 3_000 }),
    email({ subject: "Re: Pricing", from: "ryan@spotparking.com", to: ["b@beta.com"], timestamp: 4_000 }),
    email({ subject: "Pricing", from: "c@gamma.com", to: ["ryan@spotparking.com"], timestamp: 5_000 }),
  ]);
  assert.equal(threads.length, 3);
  assert.deepEqual(
    threads.map((thread) => thread.messages.length).sort(),
    [1, 2, 2],
  );
});

test("empty subjects do not merge without header links", () => {
  const threads = groupCrmEmailThreads([
    email({ subject: "", from: "a@x.com", to: ["ryan@spotparking.com"], timestamp: 1_000 }),
    email({ subject: "Re:", from: "a@x.com", to: ["ryan@spotparking.com"], timestamp: 2_000 }),
  ]);
  assert.equal(threads.length, 2);
});

test("threads sort newest first with participants and attachment totals", () => {
  const threads = groupCrmEmailThreads([
    email({
      subject: "Older thread about the north garage rollout",
      from: "a@x.com",
      to: ["ryan@spotparking.com"],
      timestamp: 1_000,
      attachmentCount: 2,
    }),
    email({
      subject: "Newer thread about the south garage rollout",
      from: "b@y.com",
      to: ["ryan@spotparking.com"],
      timestamp: 9_000,
    }),
  ]);
  assert.equal(threads[0]!.subject, "Newer thread about the south garage rollout");
  assert.equal(threads[1]!.attachmentCount, 2);
  assert.deepEqual(threads[1]!.participants.sort(), ["a@x.com", "ryan@spotparking.com"]);
});
