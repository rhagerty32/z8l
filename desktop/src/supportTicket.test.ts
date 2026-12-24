import assert from "node:assert/strict";
import test from "node:test";
import { supportTicketInThread, type SupportMessage } from "./supportTicket.ts";

const SELF = ["ryan@spotparking.com"];
const SUBJECT = "Request #30793966: How would you rate the support you received?";

const surveyHtml = [5, 4, 3, 2, 1]
  .map(
    (score) =>
      `<a href="https://surveys.example.com/form?overall_csat=${score}&amp;ticket_id=30793966">` +
      `${["", "Very Dissatisfied", "Dissatisfied", "Neither Satisfied nor Dissatisfied", "Satisfied", "Very Satisfied"][score]}</a>`,
  )
  .join("");

const twilioSurvey: SupportMessage = {
  id: "survey",
  from: "support@twilio.zendesk.com",
  fromName: "Twilio Support",
  replyTo: ["support+idz-example@twilio.zendesk.com"],
  sentAt: "2026-12-24T21:06:40.000Z",
  body: [
    "## In replies all text above this line is added to the ticket ##",
    "",
    "Hello ryan@spotparking.com,",
    "We'd love to hear what you think of our customer support on this ticket. Please take a moment to answer our survey below and tell us how we can improve:",
    "",
    "How satisfied were you overall with your interaction with support?",
    "",
    " Very Satisfied Very Satisfied",
    "",
    " Satisfied Satisfied",
    "",
    "Here's a reminder of what your ticket was about:",
    "",
    "Ruben Castilla (Twilio)",
    "Dec 24, 2026, 12:10 PM PST",
    "Hi Ryan,",
    "",
    "I'm glad to hear that everything is working correctly on your side and that your ISV Secondary Brand registration and live assets remain unaffected. As requested, I’ll go ahead and mark this ticket as solved.",
  ].join("\n"),
  quotedBody: [
    "ryan@spotparking.com",
    "Dec 24, 2026, 11:59 AM PST",
    "Hi Ruben,",
    "",
    "We checked our console and confirmed that ISV Secondary Brand registration is now enabled and our existing brand, campaigns, and live number are unaffected.",
    "",
    "Everything looks good on our end — please go ahead and mark ticket #30793966 as solved. Thanks again for your help!",
    "",
    "Best,",
    "Ryan Hagerty",
    "Spot Parking",
    "",
    "Ruben Castilla (Twilio)",
    "Dec 24, 2026, 11:08 AM PST",
    "Hi Ryan,",
    "",
    "The change to convert your Primary Business Profile to “ISV Reseller or Partner” has now been completed. Please review your console to confirm, and let us know so we can mark this case as solved.",
    "",
    "To ensure we address your inquiry accurately, I'll be marking this ticket as pending while we await your response.",
  ].join("\n"),
  htmlBody: surveyHtml,
};

test("the Twilio solved + survey email becomes a header card and timeline", () => {
  const { ticket, hide } = supportTicketInThread(twilioSurvey, [twilioSurvey], SUBJECT, SELF);
  assert.equal(hide, false);
  assert.ok(ticket);
  assert.equal(ticket.provider, "Zendesk");
  assert.equal(ticket.company, "Twilio");
  assert.equal(ticket.ticketId, "30793966");
  assert.equal(ticket.status, "solved");
  assert.equal(ticket.statusLabel, "Solved");
  assert.equal(ticket.agent, "Ruben Castilla");
  assert.equal(ticket.foldedCount, 0);
  // Recap history in order, then the solved system line. No survey boilerplate entries.
  assert.deepEqual(
    ticket.entries.map((entry) => `${entry.role}:${entry.author}`),
    ["agent:Ruben Castilla", "you:You", "agent:Ruben Castilla", "system:"],
  );
  assert.match(ticket.entries[1]!.body, /ISV Secondary Brand registration is now enabled/);
  assert.doesNotMatch(ticket.entries[1]!.body, /Ryan Hagerty/);
  assert.match(ticket.entries[2]!.body, /mark this ticket as solved/);
  assert.equal(ticket.entries[3]!.body, "Ticket solved");
  // Recap stamps convert out of PST.
  assert.equal(ticket.entries[1]!.at, "2026-12-24T19:59:00.000Z");
  assert.equal(ticket.openedAt, "2026-12-24T19:08:00.000Z");
  assert.equal(ticket.lastReplyAt, "2026-12-24T21:06:40.000Z");
  // Survey faces link to the real per-score survey URLs, best first.
  assert.equal(ticket.survey?.question, "How satisfied were you overall with your interaction with support?");
  assert.deepEqual(
    ticket.survey?.options.map((option) => option.score),
    [5, 4, 3, 2, 1],
  );
  assert.match(ticket.survey!.options[0]!.href, /overall_csat=5/);
});

test("an open ticket folds earlier messages into the latest support bubble", () => {
  const subject = "Re: Request #30750918 — carrier filtering on prkg.link";
  const mine: SupportMessage = {
    id: "mine",
    from: "ryan@spotparking.com",
    fromSelf: true,
    sentAt: "2026-12-18T23:02:00.000Z",
    body: "Messages with our branded short domain are being carrier-filtered (Error 30007). Can you check?",
  };
  const reply: SupportMessage = {
    id: "reply",
    from: "support@twilio.zendesk.com",
    fromName: "Twilio Support",
    replyTo: ["support+id-example@twilio.zendesk.com"],
    sentAt: "2026-12-21T16:14:00.000Z",
    body: [
      "##- Please type your reply above this line -##",
      "",
      "Hi Ryan,",
      "",
      "We've escalated this to our specialized messaging team and placed the ticket on hold while they investigate the filtering (Error 30007). We'll update you here as soon as we hear back.",
      "",
      "Best regards,",
      "Twilio Support",
    ].join("\n"),
  };
  const earlier = supportTicketInThread(mine, [mine, reply], subject, SELF);
  assert.equal(earlier.ticket, null);
  assert.equal(earlier.hide, true);
  const { ticket } = supportTicketInThread(reply, [mine, reply], subject, SELF);
  assert.ok(ticket);
  assert.equal(ticket.status, "on-hold");
  assert.equal(ticket.statusLabel, "On hold");
  assert.equal(ticket.escalated, true);
  assert.deepEqual(ticket.tags, ["Error 30007"]);
  assert.equal(ticket.foldedCount, 1);
  assert.deepEqual(ticket.hiddenIds, ["mine"]);
  assert.equal(ticket.survey, undefined);
  assert.deepEqual(
    ticket.entries.map((entry) => entry.role),
    ["you", "agent", "system"],
  );
  assert.doesNotMatch(ticket.entries[1]!.body, /type your reply above/);
});

test("a pending ticket says it is waiting on you, not solved", () => {
  const message: SupportMessage = {
    id: "pending",
    from: "support@acme.zendesk.com",
    fromName: "Jamie Lee (Acme Support)",
    sentAt: "2026-12-20T17:00:00.000Z",
    body: "Hi Ryan,\n\nWe made the change. Let us know so we can mark this case as solved. I'll be marking this ticket as pending while we await your response.",
  };
  const { ticket } = supportTicketInThread(message, [message], "Request #12345: profile change", SELF);
  assert.ok(ticket);
  assert.equal(ticket.company, "Acme");
  assert.equal(ticket.agent, "Jamie Lee");
  assert.equal(ticket.status, "pending");
  assert.equal(ticket.statusLabel, "Pending · waiting on you");
});

test("ordinary mail mentioning a ticket stays an ordinary bubble", () => {
  const cases: SupportMessage[] = [
    {
      id: "a",
      from: "friend@example.com",
      fromName: "Friend",
      sentAt: "2026-12-20T17:00:00.000Z",
      body: "Did support ever close ticket #12345 for you? Request #12345 sounded stuck.",
    },
    {
      id: "b",
      from: "notifications@github.com",
      fromName: "GitHub",
      sentAt: "2026-12-20T17:00:00.000Z",
      body: "Issue #12345 was closed. ## In replies all text above this line is added to the ticket ##",
    },
    {
      id: "c",
      from: "support@twilio.com",
      fromName: "Twilio Support",
      sentAt: "2026-12-20T17:00:00.000Z",
      body: "Your monthly invoice is ready.",
    },
  ];
  for (const message of cases) {
    const view = supportTicketInThread(message, [message], "Ticket #12345 update", SELF);
    assert.equal(view.ticket, null, message.id);
    assert.equal(view.hide, false, message.id);
  }
});

test("a Zendesk message with nothing parseable falls back to the normal bubble", () => {
  const message: SupportMessage = {
    id: "empty",
    from: "support@acme.zendesk.com",
    fromName: "Acme Support",
    sentAt: "2026-12-20T17:00:00.000Z",
    body: "## In replies all text above this line is added to the ticket ##",
  };
  const view = supportTicketInThread(message, [message], "Request #12345", SELF);
  assert.equal(view.ticket, null);
});
