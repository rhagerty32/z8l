import assert from "node:assert/strict";
import test from "node:test";
import { Priority } from "./gmailQuota.js";
import { HydrateFlights, newestPartialInboxThreads } from "./hydrateFlights.js";
import type { Conversation, Message } from "./types.js";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

test("a click on a thread being warmed in the background starts its own fetch", async () => {
  const flights = new HydrateFlights();
  const background = deferred();
  let starts = 0;
  const bg = flights.run("t1", Priority.background, async () => {
    starts += 1;
    await background.promise;
  });
  let clickDone = false;
  const click = flights.run("t1", Priority.interactive, async () => {
    starts += 1;
  });
  await click.then(() => (clickDone = true));
  assert.equal(starts, 2, "the interactive fetch did not wait behind the background one");
  assert.equal(clickDone, true);
  background.resolve();
  await bg;
  assert.equal(flights.has("t1"), false);
});

test("a second click joins the fetch already running at the same or higher priority", async () => {
  const flights = new HydrateFlights();
  const gate = deferred();
  let starts = 0;
  const first = flights.run("t1", Priority.interactive, async () => {
    starts += 1;
    await gate.promise;
  });
  const second = flights.run("t1", Priority.interactive, async () => {
    starts += 1;
  });
  const warm = flights.run("t1", Priority.background, async () => {
    starts += 1;
  });
  assert.equal(second, first);
  assert.equal(warm, first);
  assert.equal(flights.any("t1"), first);
  gate.resolve();
  await Promise.all([first, second, warm]);
  assert.equal(starts, 1);
  assert.equal(flights.any("t1"), undefined);
});

test("a failed fetch clears its flight so the next open retries", async () => {
  const flights = new HydrateFlights();
  await assert.rejects(
    flights.run("t1", Priority.interactive, async () => {
      throw new Error("offline");
    }),
  );
  assert.equal(flights.has("t1"), false);
});

test("newest snippet-only inbox threads are warmed first, newest first", () => {
  const conv = (id: string, at: string, mailbox = "inbox") =>
    ({ id, mailbox, lastMessageAt: at }) as unknown as Conversation;
  const partial = [{ id: "m", isPartial: true }] as Message[];
  const full = [{ id: "m", isPartial: false }] as Message[];
  const conversations = [
    conv("old", "2026-12-01T10:00:00Z"),
    conv("new", "2026-12-07T10:20:00Z"),
    conv("mid", "2026-12-05T10:00:00Z"),
    conv("loaded", "2026-12-07T11:00:00Z"),
    conv("archived", "2026-12-07T12:00:00Z", "archive"),
  ];
  const messages = { old: partial, new: partial, mid: partial, loaded: full, archived: partial };
  assert.deepEqual(newestPartialInboxThreads(conversations, messages, 2), ["new", "mid"]);
  assert.deepEqual(newestPartialInboxThreads(conversations, messages, 5, new Set(["old", "loaded"])), ["old"]);
  assert.deepEqual(newestPartialInboxThreads(conversations, messages, 0), []);
});
