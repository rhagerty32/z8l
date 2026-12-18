import assert from "node:assert/strict";
import test from "node:test";

const mem = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => mem.get(key) ?? null,
    setItem: (key: string, value: string) => {
      mem.set(key, value);
    },
    removeItem: (key: string) => {
      mem.delete(key);
    },
  },
});

const review = await import("./reviewWindow.ts");

const quiet = { enabled: true, days: [1, 2, 3, 4, 5], start: "08:00", end: "18:00" };
const sundayNight = new Date("2026-09-27T23:20:00.000Z");

test("preview subject, reply lines, and reviewer overlap", () => {
  assert.equal(review.previewSubject("Q3 pricing update", 1), "[Review] Q3 pricing update");
  assert.equal(review.previewSubject("Q3 pricing update", 2), "[Review v2] Q3 pricing update");
  assert.equal(review.classifyReply("Hold"), "hold");
  assert.equal(review.classifyReply("send early\nthanks"), "send_early");
  assert.equal(review.classifyReply("The attachment is the old file"), "concern");
  assert.equal(review.reviewVoteKeyword("Re: [Review] Fees", "Looks good"), "Looks good");
  assert.equal(review.reviewVoteKeyword("Re: Fees", "Looks good"), null);
  assert.deepEqual(review.overlappingReviewers(["maya@northline.co", "ada@firm.test"], ["Maya@northline.co"]), [
    "maya@northline.co",
  ]);
});

test("quiet hours offer the next allowed morning", () => {
  assert.equal(review.withinSendingHours(sundayNight, quiet, "UTC"), false);
  const offer = review.quietMoveOffer(sundayNight, quiet, "UTC");
  assert.ok(offer);
  assert.equal(offer?.moveTo.toISOString(), "2026-09-28T08:00:00.000Z");
  assert.match(offer?.endsLabel ?? "", /11:20/);
});

test("delay defaults to one hour and until-approved has no timer", () => {
  const now = new Date("2026-09-27T18:14:00.000Z");
  const hour = review.computeSendAt(60, now, "UTC");
  assert.equal(hour?.toISOString(), "2026-09-27T19:14:00.000Z");
  assert.equal(review.computeSendAt("until_approved", now, "UTC"), null);
  const tomorrow = review.computeSendAt("tomorrow_9am", now, "UTC");
  assert.equal(tomorrow?.toISOString(), "2026-09-28T09:00:00.000Z");
});

test("preview text keeps real recipients off the send list and names them in the header", () => {
  const text = review.buildPreviewText({
    sendAt: new Date("2026-09-27T19:14:00.000Z"),
    timeZone: "UTC",
    now: new Date("2026-09-27T18:14:00.000Z"),
    to: ["client@acme.com"],
    cc: [],
    bcc: ["hidden@acme.com"],
    subject: "Q3 pricing update",
    attachments: [{ name: "pricing.pdf", size: "12 KB" }],
    body: "Here is the update.",
    version: 1,
    links: { sendEarly: "https://worker.test/r/send", hold: "https://worker.test/r/hold" },
    concernMailto: "mailto:ryan@z8l.app?subject=Re:%20review",
  });
  assert.match(text, /\[?/);
  assert.match(text, /To: client@acme.com/);
  assert.match(text, /Bcc: hidden@acme.com/);
  assert.match(text, /pricing.pdf/);
  assert.match(text, /Send now: https:\/\/worker.test\/r\/send/);
  assert.match(text, /Hold: https:\/\/worker.test\/r\/hold/);
  assert.match(text, /^No action needed — this sends automatically at 7:14 PM UTC \(in 1 hour\)\./);
  assert.match(text, /Here is the update/);
  assert.equal(text.startsWith("To:"), false);
});

test("concerns, holds, and late notices update reviewer status", () => {
  review.resetReviewWindowForTests();
  const base = {
    id: "s1",
    accountId: "ryan@z8l.app",
    conversationId: "c1",
    scheduledMessageId: "m1",
    subject: "Q3 pricing update",
    reviewerEmails: ["ada@firm.test", "bo@firm.test"],
    previewMessageIds: [],
    previewThreadIds: ["t1"],
    version: 1,
    sendAt: new Date(Date.parse("2026-09-27T18:20:00.000Z")).toISOString(),
    delay: 60 as const,
    state: "pending_review" as const,
    createdAt: "2026-09-27T18:00:00.000Z",
    events: [],
  };
  const absorbed = review.absorbPreviewReplies({
    send: base,
    selfEmail: "ryan@z8l.app",
    now: "2026-09-27T18:14:00.000Z",
    messages: [
      { id: "r1", from: "ada@firm.test", body: "The total is wrong", sentAt: "2026-09-27T18:12:00.000Z" },
      { id: "r2", from: "bo@firm.test", body: "send", sentAt: "2026-09-27T18:13:00.000Z" },
    ],
  });
  assert.equal(absorbed.concern, true);
  assert.equal(absorbed.lateConcern, true);
  assert.deepEqual(absorbed.votes, ["bo@firm.test"]);
  const views = review.reviewerViews(absorbed.send);
  assert.equal(views.find((item) => item.email.startsWith("ada"))?.status, "Concern");
  assert.equal(views.find((item) => item.email.startsWith("bo"))?.status, "Voted send early");
  const copy = review.bannerCopy(absorbed.send, Date.parse("2026-09-27T18:14:00.000Z"), "UTC");
  assert.equal(copy.tone, "warn");
  assert.match(copy.text, /ada raised a concern/i);
  assert.equal(review.editPrefersRestart(absorbed.send), true);

  const held = review.absorbPreviewReplies({
    send: base,
    selfEmail: "ryan@z8l.app",
    now: "2026-09-27T18:14:00.000Z",
    messages: [{ id: "h1", from: "ada@firm.test", body: "hold", sentAt: "2026-09-27T18:10:00.000Z" }],
  });
  assert.equal(held.hold, true);
  assert.equal(held.send.state, "on_hold");
  assert.match(review.bannerCopy(held.send, Date.parse("2026-09-27T18:14:00.000Z"), "UTC").text, /On hold/);
});

test("a bounce is filed on the reviewer the notice names", () => {
  review.resetReviewWindowForTests();
  const base = {
    id: "s1",
    accountId: "ryan@z8l.app",
    conversationId: "c1",
    scheduledMessageId: "m1",
    subject: "Q3 pricing update",
    reviewerEmails: ["ada@firm.test", "bo@firm.test"],
    previewMessageIds: [],
    previewThreadIds: ["t1"],
    version: 1,
    sendAt: "2026-09-27T19:14:00.000Z",
    delay: 60 as const,
    state: "pending_review" as const,
    createdAt: "2026-09-27T18:00:00.000Z",
    events: [],
  };
  const absorbed = review.absorbPreviewReplies({
    send: base,
    selfEmail: "ryan@z8l.app",
    now: "2026-09-27T18:14:00.000Z",
    messages: [
      {
        id: "b1",
        from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
        body: "Delivery incomplete\nFinal-Recipient: rfc822; ada@firm.test\nStatus: 5.1.1",
        sentAt: "2026-09-27T18:12:00.000Z",
      },
    ],
  });
  assert.equal(absorbed.concern, false);
  const views = review.reviewerViews(absorbed.send);
  assert.equal(views.find((item) => item.email === "ada@firm.test")?.status, "Bounced");
  assert.equal(views.find((item) => item.email === "bo@firm.test")?.status, "Pending");
  assert.equal(absorbed.send.events.some((event) => event.type === "concern"), false);
  const copy = review.bannerCopy(absorbed.send, Date.parse("2026-09-27T18:14:00.000Z"), "UTC");
  assert.equal(copy.tone, "default");

  const unnamed = review.absorbPreviewReplies({
    send: base,
    selfEmail: "ryan@z8l.app",
    now: "2026-09-27T18:14:00.000Z",
    messages: [
      {
        id: "b2",
        from: "postmaster@firm.test",
        body: "Message undeliverable",
        sentAt: "2026-09-27T18:13:00.000Z",
      },
    ],
  });
  assert.equal(unnamed.send.events.length, 0);
  assert.equal(review.reviewerViews(unnamed.send).every((item) => item.status === "Pending"), true);
});

test("cancellation notes name the preview version", () => {
  const cancelled = review.cancelledNote("Q3 pricing update", 1, "cancelled");
  assert.equal(cancelled.subject, "Cancelled: [Review] Q3 pricing update");
  assert.match(cancelled.text, /will not go out/);
  const replaced = review.cancelledNote("Q3 pricing update", 1, "replaced");
  assert.match(replaced.subject, /\[Review\]/);
  assert.match(replaced.text, /newer preview replaces this one/);
  assert.equal(review.reviewIdempotencyKey("send-1", 2), "send-1:v2");
  assert.equal(review.LAST_REVIEWER_NOTICE.includes("normal scheduled send"), true);
});

test("empty reviewer list is detectable and groups persist a default", () => {
  review.resetReviewWindowForTests();
  assert.deepEqual(review.resolveReviewers(null, []), []);
  review.saveReviewGroup({
    id: "g1",
    accountId: "ryan@z8l.app",
    name: "Founders",
    memberEmails: ["Ada@firm.test"],
    isDefault: true,
  });
  assert.equal(review.defaultGroup("ryan@z8l.app")?.name, "Founders");
  assert.deepEqual(review.defaultGroup("ryan@z8l.app")?.memberEmails, ["ada@firm.test"]);
  assert.equal(review.settingsFor("ryan@z8l.app").defaultDelay, 60);
  assert.equal(review.settingsFor("ryan@z8l.app").notifyOnVotes, false);
});

test("review stays off until a group or another reviewer exists", () => {
  review.resetReviewWindowForTests();
  const account = "solo@z8l.app";
  review.toggleComposerReview("compose", account);
  assert.equal(review.composerReview("compose", account).enabled, false);
  review.updateComposerReview("compose", account, { extraEmails: ["ada@firm.test"] });
  assert.equal(review.composerReview("compose", account).enabled, true);
  review.updateComposerReview("compose", account, { extraEmails: [] });
  assert.equal(review.composerReview("compose", account).enabled, false);
  review.saveReviewGroup({
    id: "solo-group",
    accountId: account,
    name: "Desk",
    memberEmails: ["bee@firm.test"],
    isDefault: true,
  });
  review.updateComposerReview("compose", account, { groupId: "solo-group" });
  assert.equal(review.reviewReady(account, review.composerReview("compose", account)), true);
  assert.equal(review.composerReview("compose", account).enabled, true);
});
