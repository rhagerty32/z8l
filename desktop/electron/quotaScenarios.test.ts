import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { GmailAPIClient, registerLimiter } from "./gmailApi.js";
import { GmailSync } from "./gmailSync.js";
import { DEFAULT_LIMITS, GmailLimiter, gmailUnits, Priority } from "./gmailQuota.js";
import { FakeClock, jsonResponse } from "./testSupport.js";

/**
 * Drives the real client, limiter, and sync code against a mocked Gmail on a virtual clock and
 * records the quota units each user-visible scenario spends. Set Z8L_QUOTA_REPORT=1 to print the
 * table, Z8L_QUOTA_JSON=/path to save it.
 */

const PER_MINUTE_LIMIT = 6000;
const rows: Record<string, unknown>[] = [];

function mockThread(id: string, label = "INBOX") {
  return {
    id,
    messages: [
      {
        id: `m-${id}`,
        threadId: id,
        labelIds: [label],
        snippet: `snippet ${id}`,
        internalDate: String(1_700_000_000_000 + Number(id.replace(/\D/g, "") || 0)),
        payload: {
          mimeType: "text/plain",
          headers: [
            { name: "From", value: "Sender <sender@example.com>" },
            { name: "To", value: "me@example.com" },
            { name: "Subject", value: `Thread ${id}` },
            { name: "Message-ID", value: `<${id}@example.com>` },
          ],
          body: { size: 5, data: "aGVsbG8" },
        },
      },
    ],
  };
}

function setup() {
  const clock = new FakeClock();
  const limiter = new GmailLimiter({ clock });
  registerLimiter("me", limiter);
  const calls: { method: string; path: string; at: number }[] = [];
  const labelThreads: Record<string, string[]> = {
    INBOX: Array.from({ length: 50 }, (_, i) => `i${i}`),
    SENT: Array.from({ length: 25 }, (_, i) => `s${i}`),
    DRAFT: Array.from({ length: 10 }, (_, i) => `d${i}`),
    TRASH: Array.from({ length: 10 }, (_, i) => `t${i}`),
    SPAM: Array.from({ length: 25 }, (_, i) => `p${i}`),
  };
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/gmail/v1/users/me/", "");
    calls.push({ method: init.method ?? "GET", path, at: clock.now() });
    if (path === "profile") return jsonResponse({ emailAddress: "me@example.com", historyId: "1000" });
    if (path === "threads") {
      const label = url.searchParams.get("labelIds") ?? "INBOX";
      return jsonResponse({ threads: (labelThreads[label] ?? []).map((id) => ({ id })) });
    }
    if (path.startsWith("threads/") && path.endsWith("/modify")) return jsonResponse({});
    if (path.startsWith("threads/")) return jsonResponse(mockThread(path.split("/")[1]!));
    if (path === "history") return jsonResponse({ historyId: "1001" });
    if (path === "messages/send") return jsonResponse({ id: "sent1", threadId: "sent-thread" });
    if (path === "labels") return jsonResponse({ labels: [] });
    return jsonResponse({});
  }) as typeof fetch;
  return {
    clock,
    limiter,
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

function record(name: string, h: ReturnType<typeof setup>, startedAt: number, extra: Record<string, unknown> = {}) {
  const seconds = Math.max(1, (h.clock.now() - startedAt) / 1000);
  const total = h.limiter.totalUnits();
  const row = {
    scenario: name,
    totalUnits: total,
    calls: h.calls.length,
    seconds: Math.round(seconds * 10) / 10,
    typicalUnitsPerSec: Math.round((total / seconds) * 10) / 10,
    peakUnitsPerSec: h.limiter.peakUnitsPerSecond(),
    peakUnitsPerMinute: h.limiter.peakUnitsPerMinute(),
    ...extra,
  };
  rows.push(row);
  // The budget holds in every scenario: well under Gmail's 6,000 units/user/minute.
  assert.ok(h.limiter.peakUnitsPerSecond() <= DEFAULT_LIMITS.burst + DEFAULT_LIMITS.ratePerSec, `${name} 1s peak`);
  assert.ok(h.limiter.peakUnitsPerMinute() <= DEFAULT_LIMITS.burst + DEFAULT_LIMITS.ratePerSec * 60, `${name} 1m peak`);
  assert.ok(h.limiter.peakUnitsPerMinute() < PER_MINUTE_LIMIT * 0.75, `${name} stays under 75% of the minute limit`);
  return row;
}

test("scenario: initial sync (inbox 50, sent 25, drafts 10, trash 10, spam 25)", async () => {
  const h = setup();
  try {
    const t0 = h.clock.now();
    const mail = await h.clock.settle(GmailSync.pull("me@example.com", "token", () => {}));
    assert.equal(mail.conversations.length, 120);
    const row = record("initial sync", h, t0);
    // 5 list pages (10) + profile (1) + 120 metadata thread reads (40).
    assert.equal(row.totalUnits, 5 * 10 + 1 + 120 * 40);
  } finally {
    h.restore();
  }
});

test("scenario: idle hour, 2s poll before vs fallback poll vs push (no new mail)", async () => {
  const h = setup();
  try {
    // Before: history.list every 2s, peek (inbox + sent lists) every 30s, labels every 5 min.
    const before = { calls: 1800 + 120 * 2 + 12, units: 1800 * 2 + 120 * 2 * 10 + 12 };
    // After, push not configured: history.list every 60s, peek every 10 min, labels every 5 min.
    const fallback = { calls: 60 + 6 * 2 + 12, units: 60 * 2 + 6 * 2 * 10 + 12 };
    // After, push active: history every 120s, peek every 30 min, labels every 5 min, one watch renewal.
    const push = { calls: 30 + 2 * 2 + 12 + 1, units: 30 * 2 + 2 * 2 * 10 + 12 + 100 };

    // Run the "push active" hour through the real client so the numbers are measured, not just added up.
    const client = new GmailAPIClient("token", { limiter: h.limiter });
    const t0 = h.clock.now();
    const hour = (async () => {
      await client.watch("projects/z8l-prod/topics/gmail-push");
      for (let minute = 0; minute < 60; minute += 1) {
        if (minute % 2 === 0) await client.history("1000");
        if (minute % 30 === 0) {
          await client.threadPage({ labelIds: ["INBOX"], maxResults: 20 });
          await client.threadPage({ labelIds: ["SENT"], maxResults: 8 });
        }
        if (minute % 5 === 0) await client.listUserLabels();
        await h.clock.sleep(60_000);
      }
    })();
    await h.clock.settle(hour);
    const measured = record("idle hour, push active", h, t0, {
      beforeCallsPerHour: before.calls,
      beforeUnitsPerHour: before.units,
      fallbackOnlyCallsPerHour: fallback.calls,
      fallbackOnlyUnitsPerHour: fallback.units,
    });
    assert.equal(h.calls.length, push.calls, "measured Gmail calls in the hour");
    assert.equal(measured.totalUnits, push.units);
    assert.ok(push.calls < before.calls / 30);
  } finally {
    h.restore();
  }
});

test("scenario: j/k burst, 20 threads opened in 8s plus 3 prefetched ahead", async () => {
  const h = setup();
  try {
    const open = new GmailAPIClient("token", { limiter: h.limiter, priority: Priority.interactive });
    const prefetch = new GmailAPIClient("token", { limiter: h.limiter, priority: Priority.background });
    const t0 = h.clock.now();
    const loadedAt: number[] = [];
    const work: Promise<unknown>[] = [];
    for (let i = 0; i < 20; i += 1) {
      work.push(
        (async () => {
          await h.clock.sleep(i * 400);
          await open.thread(`i${i}`, "full");
          loadedAt.push(h.clock.now() - t0);
        })(),
      );
    }
    for (let i = 20; i < 23; i += 1) work.push(prefetch.thread(`i${i}`, "full"));
    await h.clock.settle(Promise.all(work));
    const row = record("j/k burst (20 opened + 3 prefetched, full threads)", h, t0, {
      lastOpenedLoadedAfterSec: Math.round(Math.max(...loadedAt) / 100) / 10,
    });
    assert.equal(row.totalUnits, 23 * gmailUnits("threads.get", "full"));
  } finally {
    h.restore();
  }
});

test("scenario: bulk archive of 500 threads, with a send in the middle", async () => {
  const h = setup();
  try {
    const archive = new GmailAPIClient("token", { limiter: h.limiter, priority: Priority.interactive });
    const send = new GmailAPIClient("token", { limiter: h.limiter, priority: Priority.send });
    const t0 = h.clock.now();
    let sentAfterMs = -1;
    const work: Promise<unknown>[] = [];
    for (let i = 0; i < 500; i += 1) work.push(archive.modifyThread(`i${i}`, [], ["INBOX"]));
    work.push(
      (async () => {
        await h.clock.sleep(20_000);
        const asked = h.clock.now();
        await send.sendMessage(Buffer.from("Subject: hi\r\n\r\nhello"));
        sentAfterMs = h.clock.now() - asked;
      })(),
    );
    await h.clock.settle(Promise.all(work));
    const row = record("bulk archive 500 threads (+ one send mid-run)", h, t0, { sendWaitedMs: sentAfterMs });
    assert.equal(row.totalUnits, 500 * 10 + 100);
    assert.ok(sentAfterMs <= 2000, `send jumped the archive queue (${sentAfterMs} ms)`);
  } finally {
    h.restore();
  }
});

test("scenario: send a message (send + refresh the sent thread)", async () => {
  const h = setup();
  try {
    const client = new GmailAPIClient("token", { limiter: h.limiter, priority: Priority.send });
    const t0 = h.clock.now();
    await h.clock.settle(
      (async () => {
        await client.sendMessage(Buffer.from("Subject: hi\r\n\r\nhello"));
        await client.thread("sent-thread", "full");
      })(),
    );
    const row = record("send one message", h, t0);
    assert.equal(row.totalUnits, 100 + 120);
  } finally {
    h.restore();
  }
});

test("scenario report", () => {
  if (process.env.Z8L_QUOTA_REPORT) console.table(rows);
  if (process.env.Z8L_QUOTA_JSON) fs.writeFileSync(process.env.Z8L_QUOTA_JSON, JSON.stringify(rows, null, 2));
  assert.ok(rows.length >= 5);
});
