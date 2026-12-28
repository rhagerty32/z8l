import assert from "node:assert/strict";
import test from "node:test";
import type { GmailThread } from "./gmailApi.js";
import { accountFromProfile, mapThreads } from "./gmailMap.js";
import { mailbox } from "./gmailOutgoing.js";
import { addSeenName, initialsFrom, naturalOrder, nameSourceOf, rankedName } from "./personNames.js";
import { applyDirectoryNames, mergeIncomingPeople } from "./peopleMerge.js";
import { directoryNames } from "./peopleApi.js";
import type { MailCache, Person } from "./types.js";

const SELF = "ryan@spotparking.app";

function msg(id: string, ts: number, headers: Record<string, string>, labels = ["INBOX"]) {
  return {
    id,
    threadId: "t",
    internalDate: String(ts),
    labelIds: labels,
    snippet: "hi",
    payload: {
      mimeType: "text/plain",
      headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
      body: { data: Buffer.from("hello there friend").toString("base64url") },
    },
  };
}

function map(threads: { id: string; messages: ReturnType<typeof msg>[] }[], partial = false) {
  return mapThreads(threads as unknown as GmailThread[], SELF, partial);
}

const person = (email: string, name: string, extra: Partial<Person> = {}): Person => ({
  name,
  email,
  initials: initialsFrom(name),
  color: "gray",
  ...extra,
});

// B1: one name per address
test("two senders behind one list address each keep their own name on their own message", () => {
  const out = map([
    {
      id: "t1",
      messages: [
        msg("m1", 1, { From: `"'Alice Ng' via Eng" <eng@googlegroups.com>`, To: "eng@googlegroups.com", Subject: "x" }),
        msg("m2", 2, { From: `"'Bob Ray' via Eng" <eng@googlegroups.com>`, To: "eng@googlegroups.com", Subject: "x" }),
      ],
    },
  ]);
  const [first, second] = Object.values(out.messages)[0]!;
  assert.equal(first!.fromName, "Alice Ng");
  assert.equal(second!.fromName, "Bob Ray");
  assert.equal(first!.fromShared, true);
  const list = out.people.find((p) => p.email === "eng@googlegroups.com")!;
  assert.deepEqual(list.seenNames, ["Alice Ng", "Bob Ray"]);
});

test("notification-service senders are marked shared and keep per-message names", () => {
  const out = map([
    {
      id: "t2",
      messages: [
        msg("m3", 3, { From: "Carol Diaz (Linear) <notifications@linear.app>", To: SELF }),
        msg("m4", 4, { From: "Dan Wu (Linear) <notifications@linear.app>", To: SELF }),
      ],
    },
  ]);
  const list = Object.values(out.messages)[0]!;
  assert.deepEqual(list.map((m) => m.fromName), ["Carol Diaz", "Dan Wu"]);
  assert.ok(list.every((m) => m.fromShared));
});

test("a List-Id header marks a sender as shared", () => {
  const out = map([
    { id: "t", messages: [msg("m", 1, { From: "Ann <ann@corp.com>", To: SELF, "List-Id": "<eng.corp.com>" })] },
  ]);
  assert.equal(Object.values(out.messages)[0]![0]!.fromShared, true);
});

test("an ordinary person is not shared", () => {
  const out = map([{ id: "t", messages: [msg("m", 1, { From: "Jen <jen@acme.com>", To: SELF })] }]);
  const only = Object.values(out.messages)[0]![0]!;
  assert.equal(only.fromShared, undefined);
  assert.equal(only.fromName, "Jen");
});

test("Zoom webinar confirmations from the same no-reply address keep per-message names", () => {
  const out = map([
    {
      id: "t-ch",
      messages: [
        msg("m-ch", 1, {
          From: "ClickHouse Learning Team <no-reply@zoom.us>",
          To: SELF,
          Subject: "ClickHouse webinar confirmation",
        }),
      ],
    },
    {
      id: "t-hs",
      messages: [
        msg("m-hs", 2, {
          From: "HubSpot Academy Onboarding <no-reply@zoom.us>",
          To: SELF,
          Subject: "Get Started With HubSpot Confirmation",
        }),
      ],
    },
  ]);
  const mapped = Object.values(out.messages).flat();
  const clickhouse = mapped.find((m) => m.gmailMessageID === "m-ch")!;
  const hubspot = mapped.find((m) => m.gmailMessageID === "m-hs")!;
  assert.equal(clickhouse.fromName, "ClickHouse Learning Team");
  assert.equal(hubspot.fromName, "HubSpot Academy Onboarding");
  assert.equal(clickhouse.fromShared, true);
  assert.equal(hubspot.fromShared, true);
  const person = out.people.find((p) => p.email === "no-reply@zoom.us")!;
  assert.deepEqual(person.seenNames, ["ClickHouse Learning Team", "HubSpot Academy Onboarding"]);
});

// B2: names typed by others
test("a name someone else typed in To does not rename a person who wrote as themselves", () => {
  const out = map([
    {
      id: "t3",
      messages: [
        msg("m5", 5, { From: "Jen <jen@acme.com>", To: SELF }),
        msg("m6", 6, {
          From: "Ops Bot <ops@acme.com>",
          To: `"Jen from Accounting (OOO)" <jen@acme.com>, "Ryan H" <${SELF}>`,
        }),
      ],
    },
  ]);
  const jen = out.people.find((p) => p.email === "jen@acme.com")!;
  assert.equal(jen.name, "Jen");
  assert.equal(jen.initials, "J");
  assert.equal(jen.nameSource, "header");
});

test("a sent message records when you last emailed each recipient", () => {
  const sentAt = new Date(1_700_000_000_000).toISOString();
  const out = map([
    {
      id: "t",
      messages: [
        msg("m1", 1_700_000_000_000, { From: `Ryan <${SELF}>`, To: "Ada <ada@x.com>", Cc: "Bea <bea@x.com>" }, ["SENT"]),
        msg("m2", 1_800_000_000_000, { From: "Cam <cam@x.com>", To: SELF }, ["INBOX"]),
        msg("m3", 1_600_000_000_000, { From: `Ryan <${SELF}>`, To: "Draft <draft@x.com>" }, ["DRAFT"]),
      ],
    },
  ]);
  assert.equal(out.people.find((item) => item.email === "ada@x.com")?.lastEmailedAt, sentAt);
  assert.equal(out.people.find((item) => item.email === "bea@x.com")?.lastEmailedAt, sentAt);
  assert.equal(out.people.find((item) => item.email === "cam@x.com")?.lastEmailedAt, undefined);
  assert.equal(out.people.find((item) => item.email === "draft@x.com")?.lastEmailedAt, undefined);
  assert.equal(out.people.find((item) => item.email === SELF)?.lastEmailedAt, undefined);
});

test("a To-line name is used when nothing better is known", () => {
  const out = map([{ id: "t", messages: [msg("m", 1, { From: "Bo <bo@x.com>", To: `"Jen Park" <jen@acme.com>` })] }]);
  const jen = out.people.find((p) => p.email === "jen@acme.com")!;
  assert.equal(jen.name, "Jen Park");
  assert.equal(jen.nameSource, "mention");
});

test("name sources rank: contact over header over other over signature over mention over local", () => {
  const pick = (a: Parameters<typeof rankedName>[0], b: Parameters<typeof rankedName>[1]) =>
    rankedName(a, b, "p@x.com").name;
  assert.equal(pick({ name: "Jen P (Acme)", source: "header" }, { name: "Jennifer Park", source: "contact" }), "Jennifer Park");
  assert.equal(pick({ name: "Jennifer Park", source: "contact" }, { name: "Jen P (Acme)", source: "header" }), "Jennifer Park");
  assert.equal(pick({ name: "Jen", source: "header" }, { name: "Jen from Accounting", source: "mention" }), "Jen");
  assert.equal(pick({ name: "Jen from Accounting", source: "mention" }, { name: "Jen", source: "header" }), "Jen");
  assert.equal(pick({ name: "Jen Park", source: "other" }, { name: "J Park", source: "signature" }), "Jen Park");
  assert.equal(pick({ name: "p", source: "local" }, { name: "Jen", source: "mention" }), "Jen");
});

test("an older cached name with no source is as weak as a name someone else typed", () => {
  assert.equal(nameSourceOf({ name: "Jen from Accounting", email: "jen@acme.com" }), "mention");
  assert.equal(nameSourceOf({ name: "jen", email: "jen@acme.com" }), "local");
  const merged = mergeIncomingPeople(
    { "jen@acme.com": person("jen@acme.com", "Jen from Accounting (OOO)") },
    [person("jen@acme.com", "Jen", { nameSource: "header" })],
  );
  assert.equal(merged["jen@acme.com"]!.name, "Jen");
});

test("a manual rename survives every later name", () => {
  const merged = mergeIncomingPeople(
    { "jen@acme.com": person("jen@acme.com", "Jenny", { nameLocked: true, nameSource: "contact" }) },
    [person("jen@acme.com", "Jennifer Park", { nameSource: "header" })],
  );
  assert.equal(merged["jen@acme.com"]!.name, "Jenny");
  assert.equal(merged["jen@acme.com"]!.initials, "J");
});

test("the signature never overrides a name from the sender's own header", () => {
  const body = "Thanks!\n\nJennifer Q. Park\nVP Sales\nAcme Corp\n555-123-4567";
  const out = map([
    {
      id: "t",
      messages: [
        {
          ...msg("m", 1, { From: "Jen <jen@acme.com>", To: SELF }),
          payload: {
            mimeType: "text/plain",
            headers: [
              { name: "From", value: "Jen <jen@acme.com>" },
              { name: "To", value: SELF },
            ],
            body: { data: Buffer.from(`Hello there.\n\n-- \n${body}`).toString("base64url") },
          },
        },
      ],
    },
  ]);
  assert.equal(out.people.find((p) => p.email === "jen@acme.com")!.name, "Jen");
});

// B3: saved contacts
test("a saved contact name beats a header name and an Other contacts name", () => {
  const cache = {
    people: { "jen@acme.com": person("jen@acme.com", "Jen P (Acme)", { nameSource: "header" }) },
  } as unknown as MailCache;
  const saved = applyDirectoryNames(cache, { "jen@acme.com": "Jennifer Park" }, ["jen@acme.com"]);
  assert.equal(saved.people["jen@acme.com"]!.name, "Jennifer Park");
  assert.equal(saved.people["jen@acme.com"]!.nameSource, "contact");
  const other = applyDirectoryNames(saved, { "jen@acme.com": "Jenny Parker" }, []);
  assert.equal(other.people["jen@acme.com"]!.name, "Jennifer Park");
});

test("an Other contacts name replaces a name a stranger typed but not the person's own header", () => {
  const cache = {
    people: {
      "a@x.com": person("a@x.com", "Ann from Billing"),
      "b@x.com": person("b@x.com", "Bea", { nameSource: "header" }),
    },
  } as unknown as MailCache;
  const next = applyDirectoryNames(cache, { "a@x.com": "Ann Lee", "b@x.com": "Beatrice Cole" }, []);
  assert.equal(next.people["a@x.com"]!.name, "Ann Lee");
  assert.equal(next.people["b@x.com"]!.name, "Bea");
});

test("the directory keeps a saved contact name when Other contacts disagree", () => {
  const rec = (name: string, email: string) => ({ names: [{ displayName: name }], emailAddresses: [{ value: email }] });
  const { names, saved } = directoryNames([rec("Jennifer Park", "Jen@acme.com")], [rec("Jenny P", "jen@acme.com"), rec("Bo", "bo@x.com")]);
  assert.equal(names["jen@acme.com"], "Jennifer Park");
  assert.equal(names["bo@x.com"], "Bo");
  assert.deepEqual(saved, ["jen@acme.com"]);
});

test("the account's own address takes the Google profile name through directory names too", () => {
  const cache = { people: { [SELF]: person(SELF, "Ryan H", { nameSource: "mention" }) } } as unknown as MailCache;
  const next = applyDirectoryNames(cache, { [SELF]: "Ryan Hagerty" }, [SELF]);
  assert.equal(next.people[SELF]!.name, "Ryan Hagerty");
});

// B6
test("an unreadable From is not drawn as a message from me", () => {
  const out = map([
    {
      id: "t4",
      messages: [
        msg("m7", 7, { From: "MAILER-DAEMON", To: SELF }),
        msg("m8", 8, { From: `"Jane Doe" <>`, To: SELF }),
      ],
    },
  ]);
  const [bounce, jane] = Object.values(out.messages)[0]!;
  assert.notEqual(bounce!.from, SELF);
  assert.equal(bounce!.fromName, "MAILER-DAEMON");
  assert.notEqual(jane!.from, SELF);
  assert.equal(jane!.fromName, "Jane Doe");
  assert.ok(!out.conversations[0]!.participantEmails.some((email) => email.startsWith("unknown:")));
});

test("an unreadable From on my own sent mail still counts as mine", () => {
  const out = map([{ id: "t", messages: [msg("m", 1, { From: "", To: "bob@y.com" }, ["SENT"])] }]);
  assert.equal(Object.values(out.messages)[0]![0]!.from, SELF);
});

// B7
test("mail sent from a send-as alias is marked as mine", () => {
  const out = map([
    {
      id: "t5",
      messages: [msg("m9", 9, { From: "Ryan Hagerty <ryan@personal.com>", To: "bob@y.com" }, ["SENT"])],
    },
  ]);
  const only = Object.values(out.messages)[0]![0]!;
  assert.equal(only.from, "ryan@personal.com");
  assert.equal(only.fromSelf, true);
});

test("the account keeps its aliases", () => {
  assert.deepEqual(accountFromProfile(SELF, "Ryan", ["ryan@personal.com"]).selfEmails, ["ryan@personal.com"]);
  assert.equal("selfEmails" in accountFromProfile(SELF, "Ryan"), false);
});

// B8
test("Reply-To and Bcc are read, and Reply-To names do not rename the sender", () => {
  const out = map([
    {
      id: "t6",
      messages: [
        msg("m10", 10, {
          From: "Vendor <noreply@vendor.com>",
          To: SELF,
          "Reply-To": `"Vendor Support Desk" <Support@vendor.com>`,
          Bcc: "audit@spotparking.app",
        }),
      ],
    },
  ]);
  const only = Object.values(out.messages)[0]![0]!;
  assert.deepEqual(only.replyTo, ["support@vendor.com"]);
  assert.deepEqual(only.bccEmails, ["audit@spotparking.app"]);
  assert.ok(!out.conversations[0]!.participantEmails.includes("audit@spotparking.app"));
  assert.equal(out.people.find((p) => p.email === "support@vendor.com"), undefined);
  assert.equal(out.people.find((p) => p.email === "noreply@vendor.com")!.name, "Vendor");
});

// B9
test("initials always match the name that was kept", () => {
  const merged = mergeIncomingPeople(
    { "jane@x.com": person("jane@x.com", "Jane Doe", { nameSource: "header" }) },
    [person("jane@x.com", "jane", { nameSource: "header" })],
  );
  assert.equal(merged["jane@x.com"]!.name, "Jane Doe");
  assert.equal(merged["jane@x.com"]!.initials, "JD");
});

// B4 (electron copy of the helpers)
test("initials skip quotes and read Last, First", () => {
  assert.equal(initialsFrom(`'Jane Doe'`), "JD");
  assert.equal(initialsFrom("Doe, Jane"), "JD");
  assert.equal(initialsFrom("Dr. Amy Lee"), "AL");
  assert.equal(initialsFrom("(ops) Bot"), "OB");
  assert.equal(initialsFrom(""), "?");
  assert.equal(naturalOrder("Jane Smith, MD"), "Jane Smith, MD");
  assert.equal(naturalOrder("Hagerty, Ryan (Spot)"), "Ryan Hagerty");
});

test("seen names stay unique and short", () => {
  let seen: string[] | undefined;
  for (const name of ["A", "A", "B", "C", "D", "E", "F", "G"]) seen = addSeenName(seen, name);
  assert.deepEqual(seen, ["B", "C", "D", "E", "F", "G"]);
});

// B10
test("a sender name with special characters is quoted so other clients read it as one name", () => {
  assert.equal(mailbox("Hagerty, Ryan", "r@x.com"), `"Hagerty, Ryan" <r@x.com>`);
  assert.equal(mailbox("Ryan (Spot)", "r@x.com"), `"Ryan (Spot)" <r@x.com>`);
  assert.equal(mailbox(`Ry "The Man" H`, "r@x.com"), `"Ry \\"The Man\\" H" <r@x.com>`);
  assert.equal(mailbox("Ryan Hagerty", "r@x.com"), "Ryan Hagerty <r@x.com>");
  assert.equal(mailbox("", "r@x.com"), "r@x.com");
  assert.match(mailbox("José García", "r@x.com"), /^=\?UTF-8\?B\?.+\?= <r@x\.com>$/);
  assert.equal(mailbox("Ryan\r\nBcc: evil@x.com", "r@x.com"), `"Ryan Bcc: evil@x.com" <r@x.com>`);
});
