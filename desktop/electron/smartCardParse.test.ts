import assert from "node:assert/strict";
import test from "node:test";
import { parseSmartCard } from "./smartCardParse.js";

test("reads a Google Docs share instead of the sample card", () => {
  const card = parseSmartCard({
    from: "Robert Zorabedian (via Google Docs) <drive-shares-dm-noreply@google.com>",
    subject: 'Document shared with you: "TEZ VALET. United Parking. Spot Parking"',
    body: "Robert Zorabedian (rmz@unitedparkingvalet.com) has invited you to edit the following document: TEZ VALET. United Parking. Spot Parking Robert Zorabedian is outside your organization.",
    html: '<a href="https://docs.google.com/document/d/FILE1/edit?usp=sharing">Open</a>',
  });
  assert.equal(card?.kind, "drive");
  if (card?.kind !== "drive") return;
  assert.equal(card.fileName, "TEZ VALET. United Parking. Spot Parking");
  assert.equal(card.sharerName, "Robert Zorabedian");
  assert.equal(card.sharerInitials, "RZ");
  assert.equal(card.permission, "Can edit");
  assert.equal(card.fileMeta, "Google Docs");
  assert.equal(card.shareScope, "Outside your organization");
  assert.equal(card.note, undefined);
  assert.equal(card.openUrl, "https://docs.google.com/document/d/FILE1/edit?usp=sharing");
});

test("reads a GitHub review request from the subject", () => {
  const card = parseSmartCard({
    from: "Dean Smith <notifications@github.com>",
    subject: "[spot-parking/api] Add citation schedule sync endpoint (#482)",
    body: "Dean Smith requested your review on pull request #482.",
  });
  assert.equal(card?.kind, "github");
  if (card?.kind !== "github") return;
  assert.equal(card.title, "Add citation schedule sync endpoint");
  assert.equal(card.prNumber, "#482");
  assert.equal(card.repoPath, "spot-parking/api");
  assert.equal(card.actorName, "Dean Smith");
  assert.equal(card.actionLine, "requested your review");
  assert.equal(card.fileCount, "");
  assert.equal(card.additions, "");
  assert.equal(card.branchLine, "");
});

test("a mention of GitHub in ordinary mail is not a pull request card", () => {
  const card = parseSmartCard({
    from: "Alex Kim <alex@example.com>",
    subject: "Scaling Slack and GitHub",
    body: "We should look at the GitHub review next week.",
  });
  assert.notEqual(card?.kind, "github");
});

test("reads a Linear issue from the subject", () => {
  const card = parseSmartCard({
    from: "Linear <notifications@linear.app>",
    subject: "cayson assigned the issue to you: [SPOT-1855] Camera pass on an open visit",
    body: "You have 1 unread notification on Linear.",
  });
  assert.equal(card?.kind, "linear");
  if (card?.kind !== "linear") return;
  assert.equal(card.issueId, "SPOT-1855");
  assert.equal(card.title, "Camera pass on an open visit");
  assert.equal(card.actorName, "Cayson");
  assert.equal(card.headerKind, "Assigned to you");
  assert.equal(card.fields.length, 0);
  assert.equal(card.commentBody, undefined);
});

test("a Linear digest without an issue id is not a sample issue", () => {
  const card = parseSmartCard({
    from: "Linear <notifications@linear.app>",
    subject: "3 unread notifications on Spot Parking",
    body: "You have 3 unread notifications on Linear.",
  });
  assert.equal(card, null);
});

test("reads a Substack post from the sender and subject", () => {
  const card = parseSmartCard({
    from: "The Pragmatic Engineer <pragmaticengineer@substack.com>",
    subject: "How Ramp builds with AI",
    body: "Ramp's CTO explains how the fintech built its own coding agent. 12 min read",
  });
  assert.equal(card?.kind, "newsletter");
  if (card?.kind !== "newsletter") return;
  assert.equal(card.publication, "The Pragmatic Engineer");
  assert.equal(card.headline, "How Ramp builds with AI");
  assert.match(card.preview, /coding agent/);
  assert.equal(card.readTime, "· 12 min read");
  assert.equal(card.authorName, "");
});

test("detects Front Range Water bill with high confidence", () => {
  const card = parseSmartCard({
    from: "Front Range Water <billing@frontrangewater.org>",
    subject: "Your December statement is ready",
    body: "Your Front Range Water bill for November service is $86.40 due Jan 5.",
  });
  assert.equal(card?.kind, "bill");
  if (card?.kind !== "bill") return;
  assert.equal(card.display, "card");
  assert.equal(card.amount, "$86.40");
  assert.equal(card.dueDate, "Jan 5");
  assert.equal(card.monogram.name, "Front Range Water");
  assert.equal(card.periodLine, "November service");
  assert.equal(card.accountLine, "");
});

test("does not turn a sales reply about target regions into an order card", () => {
  const card = parseSmartCard({
    from: "Thomas (CMC TECH) <tchi@cmctech.example>",
    subject: "Re: Spot Parking | OEM RFO – Solar-Powered ALPR",
    body: "Target regions or states, so we can size the system for winter sun hours. Whether you plan to provide your own SIMs and data plans, or want us to supply them.",
  });
  assert.equal(card, null);
});

test("still reads a Target order confirmation", () => {
  const card = parseSmartCard({
    from: "Target <orders@target.com>",
    subject: "Your order confirmation",
    body: "Your order has shipped. Tracking number 1Z999. Out for delivery Monday.",
  });
  assert.equal(card?.kind, "order");
  if (card?.kind !== "order") return;
  assert.equal(card.retailer, "Target");
  assert.equal(card.orderId, "Tracking 1Z999");
  assert.equal(card.arrival, "Out for delivery Monday");
  assert.equal(card.total, "");
  assert.equal(card.itemCount, "");
});

test("a Target promotion is not an order card", () => {
  const card = parseSmartCard({
    from: "Target Circle <targetcircle@oe.target.com>",
    subject: "Here's your birthday gift from Target Circle!",
    body: "Happy birthday! We got you a little something.",
  });
  assert.notEqual(card?.kind, "order");
});

test("a Marriott thank-you is not a sample reservation", () => {
  const card = parseSmartCard({
    from: "Courtyard By Marriott Niagara Falls, USA <noreply@marriott.com>",
    subject: "Your Hotel Stay",
    body: "Thank you for choosing our hotel for your recent stay.",
  });
  assert.equal(card, null);
});

test("reads a Marriott confirmation from the email", () => {
  const card = parseSmartCard({
    from: "Marriott <noreply@marriott.com>",
    subject: "Your reservation is confirmed",
    body: "Check-in: Mon, Jan 12. Check-out: Thu, Jan 15. 3 nights. Confirmation 7849201845.",
  });
  assert.equal(card?.kind, "hotel");
  if (card?.kind !== "hotel") return;
  assert.equal(card.confirmation, "7849201845");
  assert.equal(card.checkIn, "Mon, Jan 12");
  assert.equal(card.nights, "3");
  assert.equal(card.property, "Marriott");
});

test("United mail without a flight number is not a sample itinerary", () => {
  const card = parseSmartCard({
    from: "United Airlines <noreply@united.com>",
    subject: "Your MileagePlus summary",
    body: "Your miles posted for last month.",
  });
  assert.equal(card, null);
});

test("a coffee mention is not a sample receipt", () => {
  const card = parseSmartCard({
    from: "Little Owl Coffee <hi@littleowl.example>",
    subject: "Thanks for visiting",
    body: "See you again soon.",
  });
  assert.notEqual(card?.kind, "receipt");
});

test("a cafe receipt with a receipt number is still a receipt card", () => {
  const card = parseSmartCard({
    from: "Little Owl Coffee <receipts@littleowl.example>",
    subject: "Your receipt from Little Owl Coffee",
    body: "Your receipt from Little Owl Coffee. Latte $5.00. Tax $0.40. Total $5.40. Receipt #1842.",
  });
  assert.equal(card?.kind, "receipt");
  if (card?.kind !== "receipt") return;
  assert.equal(card.amount, "$5.00");
  assert.equal(card.monogram.name, "Little Owl Coffee");
});

test("a cloud budget alert is not a receipt, even with a legal-footer receipt word", () => {
  const card = parseSmartCard({
    from: "budgets@costalerts.example.test",
    subject: "Cloud Budgets: Account 000000000000 has a budget exceeding your alert threshold",
    body: [
      "Cloud Budget Notification",
      "January 01, 2027",
      "Account: 000000000000",
      "Budget Name: Example Monthly Cost Budget",
      "You requested that we alert you when the forecasted cost associated with your Example Monthly Cost Budget budget exceeds $1,000.00 for the current month. The month forecasted cost associated with this budget is $2,000.00.",
      "Budget Name  Budget Type  Budgeted Amount  Alert Type  Alert Threshold  FORECASTED Amount",
      "Example Monthly Cost Budget  Cost  $1,000.00  FORECASTED  > $1,000.00  $2,000.00",
      "Go to the Cloud Budgets dashboard",
      "This message was produced and distributed by Example Cloud, Inc. Example Cloud will not be bound by any term, condition or other provision which is different from or in addition to the provisions of the Customer Agreement and which is submitted in any order, receipt, acceptance, confirmation, correspondence or otherwise.",
    ].join("\n"),
  });
  assert.equal(card, null);
});

test("legal boilerplate that lists receipt with order and acceptance is not a receipt card", () => {
  const card = parseSmartCard({
    from: "alerts@notify.example.test",
    subject: "Service notice for account 000000000000",
    body: [
      "A usage report is attached for your records.",
      "Charges this period were $12.00.",
      "This notice is submitted in any order, receipt, acceptance, confirmation, correspondence or otherwise.",
    ].join("\n"),
  });
  assert.notEqual(card?.kind, "receipt");
  assert.notEqual(card?.kind, "bill");
});

test("reads Gemini meeting notes as a notes card", () => {
  const card = parseSmartCard({
    from: "Gemini <gemini-notes@google.com>",
    subject: "Notes: “Weekly Implementation Call” Dec 18, 2026",
    body: "These notes have been sent to invited guests. Rainy weather in Florida temporarily slowed down installation work at Hotel Alba.",
    html: '<a href="https://docs.google.com/document/d/FILE/edit">Open meeting notes</a>',
  });
  assert.equal(card?.kind, "notes");
  if (card?.kind !== "notes") return;
  assert.equal(card.source, "Gemini");
  assert.equal(card.meeting, "Weekly Implementation Call");
  assert.equal(card.when, "Dec 18, 2026");
  assert.equal(card.openUrl, "https://docs.google.com/document/d/FILE/edit");
  assert.match(card.summary, /Hotel Alba/);
});

test("meeting notes summary uses the first point, not glued headings", () => {
  const card = parseSmartCard({
    from: "Gemini <gemini-notes@google.com>",
    subject: "Notes: “Weekly Implementation Call” Dec 18, 2026",
    body: "Quick Notes EPGS and Hotel Alba ImplementationRainy weather in Florida temporarily slowed down installation work at Hotel Alba.",
    html: "<strong>EPGS</strong><ul><li>Rainy weather in Florida temporarily slowed down installation work at Hotel Alba.</li></ul>",
  });
  assert.equal(card?.kind, "notes");
  if (card?.kind !== "notes") return;
  assert.equal(card.summary, "Rainy weather in Florida temporarily slowed down installation work at Hotel Alba.");
});

test("reads a Read AI meeting report as a notes card", () => {
  const card = parseSmartCard({
    from: "Cooper Young <executiveassistant@e.read.ai>",
    subject: "Spot All Hands on December 4, 2026 @ 1:30 PM | Read Meeting Report",
    body: "The meeting covered sales and installation updates alongside product demonstrations for parking operators and partners.",
  });
  assert.equal(card?.kind, "notes");
  if (card?.kind !== "notes") return;
  assert.equal(card.source, "Read AI");
  assert.equal(card.meeting, "Spot All Hands");
  assert.equal(card.when, "December 4, 2026 @ 1:30 PM");
});

test("a normal message is not a meeting notes card", () => {
  const card = parseSmartCard({
    from: "Alex Kim <alex@example.com>",
    subject: "Notes from the call",
    body: "Here are the notes I promised after our call this morning.",
  });
  assert.notEqual(card?.kind, "notes");
});

test("reads a Figma team invite instead of the sample comment", () => {
  const card = parseSmartCard({
    from: "Cooper Young <no-reply@email.figma.com>",
    subject: "Cooper Young has invited you to join the team Spot Parking",
    body: "Cooper Young has invited you to join the team Spot Parking. Invited by Cooper Young. Dean Smith, Ryan Hagerty and 2 other members. Join team.",
    html: '<a href="https://click.figma.com/uni/ls/click?upn=join-team">Join team</a>',
  });
  assert.equal(card?.kind, "figma");
  if (card?.kind !== "figma") return;
  assert.equal(card.state, "team-invite");
  assert.equal(card.fileTitle, "Spot Parking");
  assert.equal(card.actorName, "Cooper Young");
  assert.equal(card.actorInitials, "CY");
  assert.equal(card.frameName, "Invited by Cooper Young");
  assert.equal(card.commentBody, "Dean Smith, Ryan Hagerty and 2 other members");
  assert.equal(card.actionLabel, "Join team");
  assert.equal(card.openUrl, "https://click.figma.com/uni/ls/click?upn=join-team");
  assert.equal(card.fileTitle.includes("Smart cards"), false);
});

test("reads a Figma comment from the email, not the sample card", () => {
  const card = parseSmartCard({
    from: "Figma <notifications@figma.com>",
    subject: "Ada Lovelace left a comment in Billing",
    body: 'Frame: Amount column\n"The amount column needs more padding on the right in dark mode."',
    html: '<a href="https://www.figma.com/design/abc/Billing?node-id=1-2">Open in Figma</a>',
  });
  assert.equal(card?.kind, "figma");
  if (card?.kind !== "figma") return;
  assert.equal(card.state, "new-comment");
  assert.equal(card.fileTitle, "Billing");
  assert.equal(card.frameName, "Amount column");
  assert.equal(card.actorName, "Ada Lovelace");
  assert.equal(card.commentBody, "The amount column needs more padding on the right in dark mode.");
  assert.equal(card.openUrl, "https://www.figma.com/design/abc/Billing?node-id=1-2");
});

test("a mention of Figma in ordinary mail is not a Figma card", () => {
  const card = parseSmartCard({
    from: "Alex Kim <alex@example.com>",
    subject: "Mockups",
    body: "I left notes in Figma on the bill card.",
  });
  assert.notEqual(card?.kind, "figma");
});

test("Figma marketing mail is not a comment card", () => {
  const card = parseSmartCard({
    from: "Figma <announcements@figma.com>",
    subject: "Congrats on joining your team in Figma!",
    body: "Jumpstart ideas with FigJam. Try Dev Mode on Figma Professional.",
  });
  assert.equal(card, null);
});

test("a messaging-campaign rejection is not a receipt or copy-code card", () => {
  const card = parseSmartCard({
    from: "a2p10dlc@notify.example.test",
    subject: "Action required: campaign CM00000000000000000000000000000000 was rejected",
    body: [
      "Your campaign was rejected after a review.",
      "Account SID: AC00000000000000000000000000000000",
      "Campaign SID: CM00000000000000000000000000000000",
      "CTA Verification Issue: We were unable to verify your Call-to-Action.",
      "Error 39901",
    ].join("\n"),
  });
  assert.equal(card, null);
});

test("a statement with no amount is not a bill card", () => {
  const card = parseSmartCard({
    from: "Front Range Water <billing@frontrangewater.org>",
    subject: "Your December statement is ready",
    body: "Front Range Water statement",
  });
  assert.equal(card, null);
});