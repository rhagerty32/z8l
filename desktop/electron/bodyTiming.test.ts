/**
 * Time from opening a thread to its full body, under a mocked Gmail latency.
 *
 * Runs the real GmailSync.hydrate and the real quota limiter against a fake Gmail that
 * answers every request after LATENCY_MS. "before" replays the old hydrateThread rules
 * (a click on a thread already being warmed was dropped; the body waited for every inline
 * image; a sync burst could drain the quota bucket and every slot). "after" uses
 * HydrateFlights, the text-first onBody pass and the limiter's interactive reserve.
 *
 * Z8L_BODY_BENCH_LATENCY_MS=150 node --test electron-dist/bodyTiming.test.js prints the table.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { registerLimiter } from "./gmailApi.js";
import { DEFAULT_LIMITS, GmailLimiter, INTERACTIVE_RESERVE_UNITS, Priority, type PriorityValue } from "./gmailQuota.js";
import { GmailSync } from "./gmailSync.js";
import { HydrateFlights } from "./hydrateFlights.js";
import type { SyncedMail } from "./types.js";

const BENCH = Number(process.env.Z8L_BODY_BENCH_LATENCY_MS) > 0;
const LATENCY_MS = BENCH ? Number(process.env.Z8L_BODY_BENCH_LATENCY_MS) : 20;
/** Background sync fetches already queued when the thread is opened. Smaller in the unit test run. */
const SYNC_LOAD = BENCH ? 16 : 6;
const INLINE_IMAGES = 3;
const PIXEL = Buffer.from("R0lGODlhAQABAAAAACw=", "base64").toString("base64url");

const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");

function fullThread(id: string) {
  const images = Array.from({ length: INLINE_IMAGES }, (_, i) => ({
    mimeType: "image/gif",
    filename: `img${i}.gif`,
    headers: [{ name: "Content-ID", value: `<img${i}@z8l>` }],
    body: { attachmentId: `att${i}`, size: 40 },
  }));
  const html = `<p>Full body for ${id}. ${images.map((_, i) => `<img src="cid:img${i}@z8l">`).join("")}</p>`;
  return {
    id,
    messages: [
      {
        id: `${id}-m1`,
        threadId: id,
        labelIds: ["INBOX", "UNREAD"],
        snippet: "Full body for",
        internalDate: String(Date.parse("2026-12-07T17:20:00Z")),
        payload: {
          mimeType: "multipart/related",
          headers: [
            { name: "From", value: "Sender <sender@example.com>" },
            { name: "To", value: "ryan@example.com" },
            { name: "Subject", value: "Bench" },
            { name: "Message-ID", value: `<${id}@example.com>` },
          ],
          parts: [{ mimeType: "text/html", body: { data: b64(html), size: html.length } }, ...images],
        },
      },
    ],
  };
}

function installFakeGmail() {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
    if (url.includes("/attachments/")) {
      return new Response(JSON.stringify({ size: 40, data: PIXEL }), { status: 200 });
    }
    const id = decodeURIComponent(/threads\/([^?]+)/.exec(url)?.[1] ?? "x");
    return new Response(JSON.stringify(fullThread(id)), { status: 200 });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

type Mode = "before" | "after";

/** Just the fetch rules of SyncWorker.hydrateThread, old and new. */
function hydrator(mode: Mode, onBody: (id: string) => void) {
  const oldInFlight = new Set<string>();
  const flights = new HydrateFlights();
  const fetchFull = async (id: string, priority: PriorityValue) => {
    const mail = await GmailSync.hydrate("ryan@example.com", "token", [id], "full", priority, {
      onBody: mode === "after" ? (body: SyncedMail) => bodyArrived(body, id) : undefined,
    });
    bodyArrived(mail, id);
  };
  const bodyArrived = (mail: SyncedMail, id: string) => {
    const messages = Object.values(mail.messages).flat();
    if (messages.length && messages.every((m) => !m.isPartial && (m.body || m.htmlBody))) onBody(id);
  };
  return async (id: string, priority: PriorityValue) => {
    if (mode === "before") {
      if (oldInFlight.has(id)) return;
      oldInFlight.add(id);
      try {
        await fetchFull(id, priority);
      } finally {
        oldInFlight.delete(id);
      }
      return;
    }
    await flights.run(id, priority, () => fetchFull(id, priority));
  };
}

async function timeToBody(mode: Mode, scenario: "cold" | "warming"): Promise<number> {
  // Before: no budget or slot held back for the user.
  // The unit-test run scales the quota 10x (same shape, a tenth of the wall time); the bench uses the real limits.
  const scale = BENCH ? 1 : 10;
  registerLimiter(
    "me",
    new GmailLimiter({
      ratePerSec: DEFAULT_LIMITS.ratePerSec * scale,
      burst: DEFAULT_LIMITS.burst * scale,
      interactiveReserve: mode === "before" ? 0 : INTERACTIVE_RESERVE_UNITS * scale,
    }),
  );
  let opened = 0;
  let bodyAt = 0;
  const target = `open-${mode}-${scenario}`;
  const hydrate = hydrator(mode, (id) => {
    if (id === target && opened && !bodyAt) bodyAt = performance.now();
  });
  // A live sync is busy in the background: that is when a new message arrives.
  const sync = Array.from({ length: SYNC_LOAD }, (_, i) =>
    GmailSync.hydrate("ryan@example.com", "token", [`sync-${mode}-${scenario}-${i}`], "metadata", Priority.background),
  );
  const warm = scenario === "warming" ? hydrate(target, Priority.background) : Promise.resolve();
  opened = performance.now();
  await hydrate(target, Priority.interactive);
  await Promise.all([warm, ...sync]);
  assert.ok(bodyAt > 0, `${mode} ${scenario} never showed the body`);
  return bodyAt - opened;
}

test("full body arrives sooner after opening a thread (mocked Gmail latency)", async () => {
  const restore = installFakeGmail();
  try {
    const rows: Record<string, Record<Mode, number>> = {};
    for (const scenario of ["cold", "warming"] as const) {
      rows[scenario] = { before: 0, after: 0 };
      for (const mode of ["before", "after"] as const) {
        rows[scenario][mode] = Math.round(await timeToBody(mode, scenario));
      }
    }
    console.log(
      `[body-timing] latency ${LATENCY_MS}ms/request, ${SYNC_LOAD} sync fetches queued, ${INLINE_IMAGES} inline images\n` +
        Object.entries(rows)
          .map(([scenario, r]) => `  ${scenario.padEnd(8)} before ${r.before}ms  after ${r.after}ms`)
          .join("\n"),
    );
    // Text no longer waits on the image round trips.
    assert.ok(rows.cold!.after < rows.cold!.before, `cold: ${rows.cold!.after} vs ${rows.cold!.before}`);
    // A click is no longer stuck behind its own background warm.
    assert.ok(rows.warming!.after < rows.warming!.before, `warming: ${rows.warming!.after} vs ${rows.warming!.before}`);
  } finally {
    restore();
  }
});

test("a full fetch hands over the text before the inline images, then the images", async () => {
  const restore = installFakeGmail();
  try {
    registerLimiter("me", new GmailLimiter({ ratePerSec: 10_000, burst: 10_000 }));
    const seen: string[] = [];
    const mail = await GmailSync.hydrate("ryan@example.com", "token", ["t-images"], "full", Priority.interactive, {
      onBody: (body) => {
        const html = Object.values(body.messages).flat()[0]?.htmlBody ?? "";
        seen.push(html.includes("data:image") ? "images" : "text");
      },
    });
    const final = Object.values(mail.messages).flat()[0]?.htmlBody ?? "";
    assert.deepEqual(seen, ["text"]);
    assert.ok(final.includes("data:image/gif"), "the second pass inlines the images");
  } finally {
    restore();
  }
});
