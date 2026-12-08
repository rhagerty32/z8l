import assert from "node:assert/strict";
import test from "node:test";

const review = await import("./reviewWindow.ts");
const email = await import("./reviewEmail.ts");

const now = new Date("2026-12-07T21:44:00.000Z");
const base = {
  sender: "ryan@spotparking.com",
  senderName: "Ryan Hagerty",
  sendAt: new Date("2026-12-07T22:44:00.000Z"),
  timeZone: "America/Denver",
  now,
  to: ["raul@client.test"],
  cc: ["ops@client.test"],
  bcc: [],
  subject: "Fees & revenue share <draft>",
  attachments: [{ name: "pricing.pdf", size: "120 KB" }],
  body: "Hi Raul,\n\nHere is the <b>fee</b> sheet.\n\nRyan",
  version: 1,
  concernMailto: "mailto:ryan@spotparking.com?subject=Re%3A%20%5BReview%5D%20Fees",
};

function hrefs(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of html.matchAll(/href="([^"]+)"[^>]*data-action="([a-z_]+)"/g)) out[match[2]!] = match[1]!.replaceAll("&amp;", "&");
  return out;
}

test("status line uses the sender's zone label, never MST", () => {
  assert.equal(review.previewStatusLine(base), "No action needed — this sends automatically at 3:44 PM MT (in 1 hour).");
  const { text, html } = email.buildReviewEmail(base);
  assert.ok(text.startsWith("No action needed — this sends automatically at 3:44 PM MT (in 1 hour)."));
  assert.match(html, /this sends automatically at 3:44 PM MT \(in 1 hour\)/i);
  assert.doesNotMatch(text + html, /\bMST\b|\bMDT\b/);
  const east = review.previewStatusLine({ ...base, timeZone: "America/New_York" });
  assert.match(east, /5:44 PM ET/);
});

test("html has the summary card, escapes everything, and hides raw urls", () => {
  const html = email.buildReviewEmailHtml(base);
  assert.match(html, /<meta name="color-scheme" content="light dark">/);
  assert.match(html, /prefers-color-scheme: dark/);
  assert.match(html, />To<\/td>[\s\S]*raul@client\.test/);
  assert.match(html, />Cc<\/td>[\s\S]*ops@client\.test/);
  assert.doesNotMatch(html, />Bcc<\/td>/);
  assert.match(html, /Fees &amp; revenue share &lt;draft&gt;/);
  assert.match(html, /pricing\.pdf/);
  assert.match(html, /Here is the &lt;b&gt;fee&lt;\/b&gt; sheet\./);
  assert.doesNotMatch(html, /<b>fee<\/b>/);
  assert.match(html, />Reply with a concern<\/a>/);
  assert.doesNotMatch(html, />\s*mailto:/);
  assert.match(html, /Ryan Hagerty \(ryan@spotparking\.com\) asked you to review/);
});

test("without worker links all three buttons are replies whose words the app understands", () => {
  const html = email.buildReviewEmailHtml(base);
  const links = hrefs(html);
  assert.deepEqual(Object.keys(links), ["looks_good", "hold", "send_now"]);
  const expected = { looks_good: "looks_good", hold: "hold", send_now: "send_early" } as const;
  for (const [id, intent] of Object.entries(expected)) {
    const url = new URL(links[id]!);
    assert.equal(url.protocol, "mailto:");
    assert.equal(url.pathname, "ryan@spotparking.com");
    const subject = url.searchParams.get("subject") ?? "";
    assert.equal(subject, "Re: [Review] Fees & revenue share <draft>");
    assert.equal(review.isPreviewReplySubject(subject, base.subject), true);
    assert.equal(review.classifyReply(url.searchParams.get("body") ?? ""), intent);
  }
  assert.match(html, /Each button opens a reply/);
});

test("worker links win for Hold and Send now when the worker minted them", () => {
  const html = email.buildReviewEmailHtml({
    ...base,
    links: { hold: "https://worker.test/r/hold", sendEarly: "https://worker.test/r/send" },
  });
  const links = hrefs(html);
  assert.equal(links.hold, "https://worker.test/r/hold");
  assert.equal(links.send_now, "https://worker.test/r/send");
  assert.match(links.looks_good!, /^mailto:/);
  assert.match(html, /open a page where you confirm/);
  const text = review.buildPreviewText({ ...base, links: { hold: "https://worker.test/r/hold", sendEarly: "https://worker.test/r/send" } });
  assert.match(text, /Hold: https:\/\/worker\.test\/r\/hold/);
  assert.match(text, /Send now: https:\/\/worker\.test\/r\/send/);
});

test("plain text part lists the same summary and reply words", () => {
  const text = review.buildPreviewText(base);
  assert.match(text, /To: raul@client\.test/);
  assert.match(text, /Cc: ops@client\.test/);
  assert.match(text, /Subject: Fees & revenue share <draft>/);
  assert.match(text, /pricing\.pdf/);
  assert.match(text, /Looks good: reply "Looks good"/);
  assert.match(text, /Hold: reply "Hold"/);
  assert.match(text, /Send now: reply "Send early"/);
  assert.match(text, /Reply with a concern/);
  assert.match(text, /Here is the <b>fee<\/b> sheet\./);
});

test("until-approved and updated versions get their own lines", () => {
  const waiting = review.previewStatusLine({ ...base, sendAt: null });
  assert.doesNotMatch(waiting, /No action needed/);
  const html = email.buildReviewEmailHtml({ ...base, version: 3 });
  assert.match(html, /Updated preview · v3/);
});

test("only safe links reach the html", () => {
  assert.equal(email.safeHref("javascript:alert(1)"), "#");
  assert.equal(email.safeHref("data:text/html,hi"), "#");
  assert.equal(email.safeHref("http://evil.test/x"), "#");
  assert.equal(email.safeHref("https://worker.test/r/a?b=1&c=2"), "https://worker.test/r/a?b=1&amp;c=2");
  assert.equal(email.safeHref("mailto:a@b.co"), "mailto:a@b.co");
  const html = email.buildReviewEmailHtml({ ...base, links: { hold: "javascript:alert(1)", sendEarly: "https://worker.test/r/send" } });
  assert.doesNotMatch(html, /javascript:/);
});

test("reply words map to the right vote", () => {
  for (const word of ["Looks good", "lgtm", "LGTM!", "Approved", "good to go", "👍"]) {
    assert.equal(review.classifyReply(word), "looks_good", word);
  }
  assert.equal(review.classifyReply("Send now"), "send_early");
  assert.equal(review.classifyReply("Send early"), "send_early");
  assert.equal(review.classifyReply("Hold."), "hold");
  assert.equal(review.classifyReply("Looks good but the fee is wrong"), "concern");
  assert.equal(review.isPreviewReplySubject("Re: [Review v2] Fees", "Fees"), true);
  assert.equal(review.isPreviewReplySubject("[Review] Fees", "Fees"), false);
  assert.equal(review.isPreviewReplySubject("Re: Fees", "Fees"), false);
});

test("a looks-good reply is recorded as approval, not a concern", () => {
  const mem = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => mem.get(key) ?? null,
      setItem: (key: string, value: string) => void mem.set(key, value),
      removeItem: (key: string) => void mem.delete(key),
    },
  });
  review.resetReviewWindowForTests();
  const send = {
    id: "s1",
    accountId: "ryan@spotparking.com",
    conversationId: "c1",
    scheduledMessageId: "m1",
    subject: "Fees",
    reviewerEmails: ["ada@firm.test", "bo@firm.test"],
    previewMessageIds: [],
    previewThreadIds: ["t1"],
    version: 1,
    sendAt: base.sendAt.toISOString(),
    delay: 60 as const,
    state: "pending_review" as const,
    createdAt: now.toISOString(),
    events: [],
  };
  const absorbed = review.absorbPreviewReplies({
    send,
    selfEmail: "ryan@spotparking.com",
    now: now.toISOString(),
    messages: [{ id: "r1", from: "ada@firm.test", body: "Looks good\n\nOn Mon, Ryan wrote:", sentAt: now.toISOString() }],
  });
  assert.equal(absorbed.concern, false);
  assert.equal(absorbed.hold, false);
  assert.deepEqual(absorbed.votes, []);
  const views = review.reviewerViews(absorbed.send);
  assert.equal(views.find((item) => item.email === "ada@firm.test")?.status, "Looks good");
  assert.equal(views.find((item) => item.email === "bo@firm.test")?.status, "Pending");
});
