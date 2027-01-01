import assert from "node:assert/strict";
import test from "node:test";
import type { CrmEmail } from "./desktopApi.ts";
import {
  applyTrackedRefresh,
  parseTrackedThreads,
  sortTrackedThreads,
  trackThread,
  untrackThread,
} from "./hubspotTracked.ts";

function email(id: string, subject: string, timestamp: number): CrmEmail {
  return {
    source: "hubspot",
    id,
    subject,
    text: "body",
    html: "",
    direction: "inbound",
    from: "maya@northline.co",
    fromName: "Maya Chen",
    to: ["ryan@spotparking.com"],
    cc: [],
    timestamp,
    redacted: false,
    attachmentCount: 0,
  };
}

test("trackThread pins with a summary and no bodies", () => {
  const threads = trackThread(
    [],
    { kind: "deal", id: "3", title: "Q3 offsite", subtitle: "Negotiation" },
    [email("1", "Older", 1000), email("2", "Newer", 2000)],
    5000,
  );
  assert.equal(threads.length, 1);
  assert.equal(threads[0].key, "deal:3");
  assert.equal(threads[0].emailCount, 2);
  assert.equal(threads[0].latestSubject, "Newer");
  assert.equal(threads[0].lastActivityAt, 2000);
  assert.equal(threads[0].refreshedAt, 5000);
  // Row summary for the native thread row: sender, participants, snippet.
  assert.equal(threads[0].latestSender, "Maya Chen");
  assert.equal(threads[0].latestSenderEmail, "maya@northline.co");
  assert.deepEqual(threads[0].participants, ["maya@northline.co", "ryan@spotparking.com"]);
  assert.equal(threads[0].snippet, "body");
  assert.equal(threads[0].attachmentCount, 0);
});

test("re-tracking keeps trackedAt and refresh updates activity", () => {
  let threads = trackThread(
    [],
    { kind: "contact", id: "1", title: "Maya", subtitle: "maya@x.co" },
    [email("1", "Hi", 1000)],
    5000,
  );
  threads = applyTrackedRefresh(threads, "contact:1", [email("1", "Hi", 1000), email("2", "Re: Hi", 9000)], 9500);
  assert.equal(threads[0].emailCount, 2);
  assert.equal(threads[0].latestSubject, "Re: Hi");
  assert.equal(threads[0].trackedAt, 5000);
  threads = trackThread(
    threads,
    { kind: "contact", id: "1", title: "Maya Chen", subtitle: "maya@x.co" },
    [email("2", "Re: Hi", 9000)],
    10000,
  );
  assert.equal(threads.length, 1);
  assert.equal(threads[0].trackedAt, 5000);
  assert.equal(threads[0].title, "Maya Chen");
});

test("untrack and parse tolerate junk", () => {
  const threads = trackThread([], { kind: "email", id: "9", title: "Pricing", subtitle: "" }, [], 1);
  assert.deepEqual(untrackThread(threads, "email:9"), []);
  assert.deepEqual(parseTrackedThreads(null), []);
  assert.deepEqual(parseTrackedThreads("not json"), []);
  assert.deepEqual(parseTrackedThreads('[{"kind":"nope","id":"1"},{"kind":"deal"}]'), []);
  const roundTrip = parseTrackedThreads(JSON.stringify(threads));
  assert.equal(roundTrip[0].key, "email:9");
});

test("sortTrackedThreads puts latest activity first", () => {
  const a = trackThread([], { kind: "deal", id: "1", title: "A", subtitle: "" }, [email("1", "x", 100)], 10);
  const b = trackThread(a, { kind: "deal", id: "2", title: "B", subtitle: "" }, [email("2", "y", 300)], 20);
  assert.deepEqual(sortTrackedThreads(b).map((t) => t.id), ["2", "1"]);
});

test("pins saved before the row summary existed still parse", () => {
  const legacy = JSON.stringify([
    {
      key: "email:9",
      kind: "email",
      id: "9",
      title: "Pricing",
      subtitle: "maya@northline.co",
      trackedAt: 1,
      lastActivityAt: 2,
      emailCount: 3,
      latestSubject: "Re: Pricing",
      refreshedAt: 4,
    },
  ]);
  const parsed = parseTrackedThreads(legacy);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].latestSubject, "Re: Pricing");
  assert.equal(parsed[0].participants, undefined);
  assert.equal(parsed[0].snippet, undefined);
  // Junk summary fields are dropped, not trusted.
  const junk = parseTrackedThreads(
    '[{"kind":"deal","id":"3","title":"Q3","participants":[1,"a@b.co"],"snippet":42}]',
  );
  assert.deepEqual(junk[0].participants, ["a@b.co"]);
  assert.equal(junk[0].snippet, undefined);
});

test("record pins keep their meta/detail row lines through parse and re-track", () => {
  const threads = trackThread(
    [],
    {
      kind: "company",
      id: "7",
      title: "Evolution Parking & Guest Services",
      subtitle: "evolutionpgs.com",
      meta: "evolutionpgs.com · Hospitality",
      detail: "150 employees · Tampa, FL",
    },
    [email("1", "Quick Questions", 1000)],
    5000,
  );
  assert.equal(threads[0].meta, "evolutionpgs.com · Hospitality");
  assert.equal(threads[0].detail, "150 employees · Tampa, FL");
  const parsed = parseTrackedThreads(JSON.stringify(threads));
  const listed = parseTrackedThreads(JSON.stringify({ items: threads, removed: [{ id: "company:7", at: "2027-01-01T00:00:00.000Z" }] }));
  assert.equal(listed[0].id, "7");
  assert.equal(parsed[0].meta, "evolutionpgs.com · Hospitality");
  assert.equal(parsed[0].detail, "150 employees · Tampa, FL");
  // Re-tracking without lines (e.g. from an association) keeps the stored ones.
  const retracked = trackThread(
    threads,
    { kind: "company", id: "7", title: "Evolution Parking & Guest Services", subtitle: "evolutionpgs.com" },
    [email("1", "Quick Questions", 1000)],
    6000,
  );
  assert.equal(retracked[0].meta, "evolutionpgs.com · Hospitality");
});
