import assert from "node:assert/strict";
import test from "node:test";
import {
  addressRows,
  bucketMean,
  civilWeekday,
  heatLegend,
  heatLevel,
  monthLabels,
  rollupMail,
  statsPersonName,
  type MailStatsSource,
  type StatsConversation,
  type StatsMessage,
} from "./mailStats.ts";

const ZONE = "America/Denver";
const NOW = new Date("2026-12-08T18:00:00.000Z");

function source(
  messages: Record<string, StatsMessage[]>,
  conversations: StatsConversation[] = [{ id: "inbox", mailbox: "inbox" }],
  account: MailStatsSource["account"] = { email: "me@x.com", selfEmails: ["alias@x.com"] },
): MailStatsSource {
  return { account, conversations, messages, now: NOW, timeZone: ZONE };
}

test("a send from the account address counts as sent without fromSelf", () => {
  const rollup = rollupMail(
    source({
      inbox: [{ from: "Me@x.com", sentAt: "2026-12-08T18:00:00.000Z", recipientEmails: ["a@x.com", "me@x.com"] }],
    }),
  );
  assert.equal(rollup.totals.sent, 1);
  assert.equal(rollup.totals.received, 0);
  assert.deepEqual(rollup.sentAddresses, [{ email: "a@x.com", count: 1 }]);
  assert.equal(rollup.receivedAddresses.length, 0);
});

test("an alias send counts as sent, and one message to two people counts once", () => {
  const rollup = rollupMail(
    source({
      inbox: [
        {
          from: "alias@x.com",
          fromSelf: true,
          sentAt: "2026-12-08T17:00:00.000Z",
          recipientEmails: ["a@x.com", "b@x.com", "a@x.com"],
          bccEmails: ["c@x.com", "Me@x.com"],
        },
      ],
    }),
  );
  assert.equal(rollup.totals.sent, 1);
  assert.equal(rollup.addressTotals.sent, 3);
  assert.deepEqual(
    rollup.sentAddresses.map((row) => row.email),
    ["a@x.com", "b@x.com", "c@x.com"],
  );
});

test("incoming mail counts as received, and mail to yourself is only sent", () => {
  const rollup = rollupMail(
    source({
      inbox: [
        { from: "Ada@x.com", sentAt: "2026-12-07T19:00:00.000Z", recipientEmails: ["me@x.com"] },
        { from: "me@x.com", sentAt: "2026-12-08T18:00:00.000Z", recipientEmails: ["me@x.com"] },
      ],
    }),
  );
  assert.equal(rollup.totals.received, 1);
  assert.equal(rollup.totals.sent, 1);
  assert.deepEqual(rollup.receivedAddresses, [{ email: "ada@x.com", count: 1 }]);
  assert.equal(rollup.sentAddresses.length, 0);
});

test("drafts, reactions, spam, and trash are left out, including earlier messages on a trashed thread", () => {
  const rollup = rollupMail(
    source(
      {
        inbox: [
          { from: "a@x.com", sentAt: "2026-12-08T18:00:00.000Z", isDraft: true },
          { from: "alias@x.com", fromSelf: true, sentAt: "2026-12-08T18:00:00.000Z", isDraft: true },
          { from: "a@x.com", sentAt: "2026-12-08T18:00:00.000Z", reaction: { emoji: "👍" } },
          { from: "kept@x.com", sentAt: "2026-12-08T18:00:00.000Z" },
        ],
        spam: [{ from: "spam@x.com", sentAt: "2026-12-08T18:00:00.000Z" }],
        trash: [
          { from: "old@x.com", sentAt: "2026-01-02T19:00:00.000Z" },
          { from: "me@x.com", sentAt: "2026-01-03T19:00:00.000Z", recipientEmails: ["old@x.com"] },
        ],
        drafts: [{ from: "me@x.com", sentAt: "2026-12-08T18:00:00.000Z" }],
      },
      [
        { id: "inbox", mailbox: "inbox" },
        { id: "spam", mailbox: "spam" },
        { id: "trash", mailbox: "trash" },
        { id: "drafts", mailbox: "drafts" },
      ],
    ),
  );
  assert.equal(rollup.totals.received, 1);
  assert.equal(rollup.totals.sent, 0);
  assert.deepEqual(rollup.receivedAddresses, [{ email: "kept@x.com", count: 1 }]);
});

test("days and hours use the passed timezone, not UTC", () => {
  const rollup = rollupMail(
    source({
      inbox: [
        { from: "a@x.com", sentAt: "2026-12-08T06:30:00.000Z" },
        { from: "b@x.com", sentAt: "2026-12-08T07:00:00.000Z" },
      ],
    }),
  );
  assert.equal(rollup.today, "2026-12-08");
  assert.equal(rollup.timeZone, ZONE);
  const monday = rollup.grid.find((cell) => cell?.date === "2026-12-07");
  const tuesday = rollup.grid.find((cell) => cell?.date === "2026-12-08");
  assert.equal(monday?.received, 1);
  assert.equal(tuesday?.received, 1);
  assert.equal(rollup.hours.received[23], 1);
  assert.equal(rollup.hours.received[0], 1);
  assert.equal(civilWeekday("2026-12-08"), "Tue");
});

test("mail older than 53 weeks stays in the year table and drops off the grid", () => {
  const rollup = rollupMail(
    source({
      inbox: [
        { from: "old@x.com", sentAt: "2025-12-07T19:00:00.000Z" },
        { from: "edge@x.com", sentAt: "2025-12-08T19:00:00.000Z" },
        { from: "now@x.com", sentAt: "2026-12-08T18:00:00.000Z" },
      ],
    }),
  );
  assert.equal(rollup.grid[0]?.date, "2025-12-08");
  assert.equal(rollup.grid.length, 53 * 7);
  assert.equal(rollup.grid.at(-1), null);
  assert.equal(rollup.window.received, 2);
  assert.equal(rollup.totals.received, 3);
  assert.equal(rollup.oldest, "2025-12-07");
  assert.equal(rollup.rolling.days365.received, 1);
  assert.deepEqual(
    rollup.years.map((year) => [year.year, year.received]),
    [
      [2026, 1],
      [2025, 2],
    ],
  );
  const older = rollup.yearGrids.find((item) => item.year === 2025);
  assert.equal(older?.grid.some((cell) => cell?.date === "2025-12-07" && cell.received === 1), true);
  assert.equal(older?.grid.some((cell) => cell && !cell.date.startsWith("2025-")), false);
  assert.equal(rollup.rolling.today.received, 1);
});

test("an address outside the top 15 is found by the filter, and shares of the full list sum to 100", () => {
  const messages: StatsMessage[] = [];
  for (let index = 0; index < 16; index++) {
    messages.push({ from: `p${String(index).padStart(2, "0")}@x.com`, sentAt: "2026-12-08T18:00:00.000Z" });
  }
  messages.push({ from: "zz-needle@x.com", sentAt: "2026-11-01T18:00:00.000Z" });
  const rollup = rollupMail(source({ inbox: messages }));
  const listed = addressRows(rollup, "received", "");
  assert.equal(listed.rows.length, 15);
  assert.equal(listed.other?.received, 2);
  const shares = [...listed.rows.map((row) => row.share ?? 0), listed.other?.share ?? 0];
  assert.equal(
    shares.reduce((sum, share) => sum + share, 0),
    100,
  );
  const found = addressRows(rollup, "received", "needle");
  assert.deepEqual(found.rows.map((row) => row.email), ["zz-needle@x.com"]);
  assert.ok(listed.rows.every((row) => row.email !== "zz-needle@x.com"));
  assert.equal(found.other, null);
});

test("category tabs, archive, and the sent folder are left out of every stat", () => {
  const rollup = rollupMail(
    source(
      {
        primary: [{ from: "ada@x.com", sentAt: "2026-12-08T18:00:00.000Z" }],
        plain: [{ from: "me@x.com", sentAt: "2026-12-08T17:00:00.000Z", recipientEmails: ["beau@x.com"] }],
        social: [{ from: "social@x.com", sentAt: "2026-12-08T18:00:00.000Z" }],
        promotions: [{ from: "promo@x.com", sentAt: "2026-12-08T18:00:00.000Z" }],
        updates: [{ from: "news@x.com", sentAt: "2026-12-08T18:00:00.000Z" }],
        forums: [{ from: "list@x.com", sentAt: "2026-12-08T18:00:00.000Z" }],
        archived: [{ from: "old@x.com", sentAt: "2026-06-01T18:00:00.000Z" }],
        sentbox: [{ from: "me@x.com", sentAt: "2026-12-01T18:00:00.000Z", recipientEmails: ["away@x.com"] }],
      },
      [
        { id: "primary", mailbox: "inbox", inboxTab: "primary" },
        { id: "plain", mailbox: "inbox" },
        { id: "social", mailbox: "inbox", inboxTab: "social" },
        { id: "promotions", mailbox: "inbox", inboxTab: "promotions" },
        { id: "updates", mailbox: "inbox", inboxTab: "updates" },
        { id: "forums", mailbox: "inbox", inboxTab: "forums" },
        { id: "archived", mailbox: "archive" },
        { id: "sentbox", mailbox: "sent" },
      ],
    ),
  );
  assert.equal(rollup.totals.received, 1);
  assert.equal(rollup.totals.sent, 1);
  assert.equal(rollup.rolling.today.received, 1);
  assert.equal(rollup.rolling.today.sent, 1);
  assert.equal(rollup.rolling.days7.received, 1);
  assert.equal(rollup.rolling.days30.received, 1);
  assert.equal(rollup.rolling.days365.received, 1);
  assert.equal(rollup.rolling.days365.sent, 1);
  assert.equal(rollup.window.received, 1);
  assert.equal(rollup.hours.received.reduce((sum, count) => sum + count, 0), 1);
  assert.equal(rollup.hours.sent.reduce((sum, count) => sum + count, 0), 1);
  assert.equal(
    rollup.volume.days.reduce((sum, bucket) => sum + bucket.received + bucket.sent, 0),
    2,
  );
  assert.equal(
    rollup.volume.months.reduce((sum, bucket) => sum + bucket.received + bucket.sent, 0),
    2,
  );
  assert.deepEqual(
    rollup.years.map((year) => [year.year, year.received, year.sent]),
    [[2026, 1, 1]],
  );
  assert.deepEqual(
    rollup.receivedAddresses.map((row) => row.email),
    ["ada@x.com"],
  );
  assert.deepEqual(
    rollup.sentAddresses.map((row) => row.email),
    ["beau@x.com"],
  );
});

test("a real name is shown and searched, and a local-part stand-in is not", () => {
  const rollup = rollupMail(
    source({
      inbox: [
        { from: "ada@x.com", sentAt: "2026-12-08T18:00:00.000Z" },
        { from: "beau@x.com", sentAt: "2026-12-08T18:00:00.000Z" },
      ],
    }),
  );
  assert.equal(statsPersonName("ada@x.com", { name: "Ada Lovelace", nameSource: "header" }), "Ada Lovelace");
  assert.equal(statsPersonName("ada@x.com", { name: "ada", nameSource: "local" }), null);
  assert.equal(statsPersonName("ada@x.com", { name: "Ada", nameSource: "header" }), null);
  assert.equal(
    statsPersonName("list@x.com", { name: "GitHub", nameSource: "header", seenNames: ["GitHub", "npm"] }),
    null,
  );
  const rows = addressRows(rollup, "received", "lovelace", { "ada@x.com": "Ada Lovelace" });
  assert.deepEqual(rows.rows, [{ email: "ada@x.com", name: "Ada Lovelace", received: 1, sent: 0, share: 50 }]);
});

test("the same name on spotparking.com and spotparking.app is one person", () => {
  const rollup = rollupMail(
    source({
      inbox: [
        { from: "cooper@spotparking.com", sentAt: "2026-12-08T18:00:00.000Z" },
        { from: "cooper@spotparking.com", sentAt: "2026-12-07T18:00:00.000Z" },
        { from: "cooper@spotparking.app", sentAt: "2026-12-08T18:00:00.000Z" },
        { from: "me@x.com", sentAt: "2026-12-08T16:00:00.000Z", recipientEmails: ["cooper@spotparking.app"] },
        { from: "dean@spotparking.app", sentAt: "2026-12-08T18:00:00.000Z" },
        { from: "list@spotparking.com", sentAt: "2026-12-08T18:00:00.000Z" },
        { from: "pat@spotparking.app", sentAt: "2026-12-08T18:00:00.000Z" },
        { from: "patrick@spotparking.app", sentAt: "2026-12-08T18:00:00.000Z" },
        { from: "ada@x.com", sentAt: "2026-12-08T18:00:00.000Z" },
      ],
    }),
  );
  const names = {
    "cooper@spotparking.com": "Cooper Young",
    "cooper@spotparking.app": "Cooper Young",
    "ada@x.com": "Ada Lovelace",
    "pat@spotparking.app": "Pat Lee",
    "patrick@spotparking.app": "Pat Lee",
  };
  const rows = addressRows(rollup, "all", "", names);
  const cooper = rows.rows.find((row) => row.name === "Cooper Young");
  assert.deepEqual(cooper, {
    email: "cooper@spotparking.app",
    emails: ["cooper@spotparking.app", "cooper@spotparking.com"],
    name: "Cooper Young",
    received: 3,
    sent: 1,
  });
  assert.equal(rows.rows.filter((row) => row.name === "Pat Lee").length, 2);
  assert.ok(rows.rows.some((row) => row.email === "dean@spotparking.app" && !row.emails));
  assert.ok(rows.rows.some((row) => row.email === "list@spotparking.com" && !row.name));
  assert.ok(rows.rows.some((row) => row.email === "ada@x.com" && !row.emails));
  const found = addressRows(rollup, "received", "spotparking.app", names);
  assert.deepEqual(
    found.rows.map((row) => row.email),
    ["cooper@spotparking.app", "dean@spotparking.app", "pat@spotparking.app", "patrick@spotparking.app"],
  );
});

test("color steps stay fixed through 40 and spread after that", () => {
  assert.equal(heatLevel(0, 10), 0);
  assert.equal(heatLevel(2, 10), 1);
  assert.equal(heatLevel(13, 20), 4);
  assert.equal(heatLegend(20), "1–2, 3–6, 7–12, 13+");
  assert.equal(heatLevel(10, 80), 1);
  assert.equal(heatLevel(80, 80), 4);
  assert.equal(heatLegend(80), "1–20, 21–40, 41–60, 61–80");
});

test("the week bars are labeled by Monday and the mean is the mean of the bars", () => {
  const rollup = rollupMail(
    source({
      inbox: [{ from: "a@x.com", sentAt: "2026-12-08T18:00:00.000Z" }],
    }),
  );
  assert.equal(rollup.volume.weeks.length, 12);
  assert.equal(rollup.volume.weeks.at(-1)?.key, "2026-12-07");
  assert.equal(rollup.volume.days.length, 14);
  assert.equal(rollup.volume.months.length, 12);
  assert.equal(rollup.volume.months[0]?.key, "2026-01");
  assert.equal(rollup.volume.months.at(-1)?.key, "2026-12");
  assert.equal(bucketMean(rollup.volume.days, "received"), 0);
  const labels = monthLabels(rollup.grid);
  assert.equal(labels[0], "Dec");
  assert.ok(labels.filter(Boolean).length > 2);
});

test("all time averages a date across years, and a year filter drops the others", () => {
  const messages = {
    inbox: [
      { from: "a@x.com", sentAt: "2025-01-10T18:00:00.000Z" },
      { from: "a@x.com", sentAt: "2025-01-10T19:00:00.000Z" },
      { from: "b@x.com", sentAt: "2026-01-10T18:00:00.000Z" },
      { from: "c@x.com", sentAt: "2026-06-01T18:00:00.000Z" },
    ],
  };
  const rollup = rollupMail(source(messages));
  const january = rollup.averageGrid.find((cell) => cell?.date === "2024-01-10");
  assert.equal(january?.received, 1.5);
  const june = rollup.averageGrid.find((cell) => cell?.date === "2024-06-01");
  assert.equal(june?.received, 0.5);
  const early = rollup.averageGrid.find((cell) => cell?.date === "2024-01-01");
  assert.equal(early?.received, 0);
  const year = rollupMail({ ...source(messages), year: 2026 });
  assert.equal(year.totals.received, 2);
  assert.equal(year.through, "2026-12-08");
  assert.equal(year.volume.months[0]?.key, "2026-01");
  assert.equal(year.hours.received.reduce((sum, count) => sum + count, 0), 2);
  assert.equal(rollup.hours.received.reduce((sum, count) => sum + count, 0), 4);
});

test("an hour stays on the local clock, including the year boundary", () => {
  const rollup = rollupMail(
    source({
      inbox: [
        { from: "eve@x.com", sentAt: "2026-01-01T06:30:00.000Z" },
        { from: "noon@x.com", sentAt: "2026-06-01T18:00:00.000Z" },
      ],
    }),
  );
  assert.equal(rollup.hours.received[23], 1);
  assert.equal(rollup.hours.received[12], 1);
  const prior = rollupMail({
    ...source({
      inbox: [
        { from: "eve@x.com", sentAt: "2026-01-01T06:30:00.000Z" },
        { from: "noon@x.com", sentAt: "2026-06-01T18:00:00.000Z" },
      ],
    }),
    year: 2025,
  });
  assert.equal(prior.hours.received[23], 1);
  assert.equal(prior.hours.received.reduce((sum, count) => sum + count, 0), 1);
  assert.equal(prior.totals.received, 1);
  const later = rollupMail({
    ...source({
      inbox: [
        { from: "eve@x.com", sentAt: "2026-01-01T06:30:00.000Z" },
        { from: "noon@x.com", sentAt: "2026-06-01T18:00:00.000Z" },
      ],
    }),
    year: 2026,
  });
  assert.equal(later.hours.received[12], 1);
  assert.equal(later.hours.received[23], 0);
});
