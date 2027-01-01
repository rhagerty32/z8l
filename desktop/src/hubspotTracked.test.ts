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
  assert.ok(!JSON.stringify(threads).includes("body"));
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
