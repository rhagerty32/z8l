import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { AppleIntelligenceUnavailableError, type GeneratedSummary } from "./appleIntelligence.js";
import {
  buildSummaryInput,
  getOrGenerateSummary,
  type SummaryDeps,
  type SummaryThreadContext,
} from "./summaries.js";
import { SUMMARY_SCHEMA, SummaryStore } from "./summaryStore.js";
import type { Message } from "./types.js";

const ME = "ryan@spotparking.com";
const NOW = Date.parse("2026-12-20T15:00:00Z");

function message(id: string, patch: Partial<Message> = {}): Message {
  return {
    id,
    conversationID: "c1",
    from: "carly@evolutionpgs.com",
    sentAt: new Date(NOW - 3_600_000).toISOString(),
    body: `Body of ${id}. The launch moved to Friday and the budget is approved.`,
    recipientEmails: [ME],
    attachments: [],
    gmailMessageID: `g-${id}`,
    ...patch,
  };
}

function context(messages: Message[]): SummaryThreadContext {
  return {
    subject: "Launch plan",
    messages,
    people: {
      "carly@evolutionpgs.com": {
        name: "Carly Houman",
        email: "carly@evolutionpgs.com",
        initials: "CH",
        color: "blue",
      },
    },
    selfEmails: new Set([ME]),
  };
}

function harness(messages: Message[]) {
  const db = new DatabaseSync(":memory:");
  db.exec(SUMMARY_SCHEMA);
  const store = new SummaryStore(db);
  let calls = 0;
  const prompts: string[] = [];
  const deps: SummaryDeps = {
    store,
    loadThread: () => context(messages),
    generate: async (prompt: string): Promise<GeneratedSummary> => {
      calls += 1;
      prompts.push(prompt);
      return { summary: `Summary ${calls}.` };
    },
    now: () => NOW,
  };
  return { db, store, deps, calls: () => calls, prompts };
}

test("generates once, then serves the cache", async () => {
  const { deps, calls } = harness([message("m1"), message("m2", { from: ME })]);

  const first = await getOrGenerateSummary(deps, { conversationID: "c1" });
  assert.equal(first.status, "ok");
  if (first.status !== "ok") return;
  assert.equal(first.cached, false);
  assert.equal(first.summary, "Summary 1.");
  assert.equal(first.generatedAt, NOW);

  const second = await getOrGenerateSummary(deps, { conversationID: "c1" });
  assert.equal(second.status, "ok");
  if (second.status !== "ok") return;
  assert.equal(second.cached, true);
  assert.equal(second.summary, "Summary 1.");
  assert.equal(calls(), 1);
});

test("a new message invalidates the cached thread summary", async () => {
  const messages = [message("m1")];
  const { deps, calls } = harness(messages);

  await getOrGenerateSummary(deps, { conversationID: "c1" });
  messages.push(message("m2", { body: "Actually, launch moved again to Monday." }));

  const stale = await getOrGenerateSummary(deps, { conversationID: "c1", cachedOnly: true });
  assert.equal(stale.status, "miss");

  const regenerated = await getOrGenerateSummary(deps, { conversationID: "c1" });
  assert.equal(regenerated.status, "ok");
  if (regenerated.status !== "ok") return;
  assert.equal(regenerated.cached, false);
  assert.equal(regenerated.summary, "Summary 2.");
  assert.equal(calls(), 2);
});

test("force regenerates past a matching cache row and recaches", async () => {
  const { deps, calls } = harness([message("m1"), message("m2", { from: ME })]);

  const first = await getOrGenerateSummary(deps, { conversationID: "c1" });
  assert.equal(first.status, "ok");
  if (first.status !== "ok") return;
  assert.equal(first.summary, "Summary 1.");

  const refreshed = await getOrGenerateSummary(deps, { conversationID: "c1", force: true });
  assert.equal(refreshed.status, "ok");
  if (refreshed.status !== "ok") return;
  assert.equal(refreshed.cached, false);
  assert.equal(refreshed.summary, "Summary 2.");
  assert.equal(calls(), 2);

  const after = await getOrGenerateSummary(deps, { conversationID: "c1" });
  assert.equal(after.status, "ok");
  if (after.status !== "ok") return;
  assert.equal(after.cached, true);
  assert.equal(after.summary, "Summary 2.");
  assert.equal(calls(), 2);
});

test("cachedOnly never generates", async () => {
  const { deps, calls } = harness([message("m1")]);
  const outcome = await getOrGenerateSummary(deps, { conversationID: "c1", cachedOnly: true });
  assert.equal(outcome.status, "miss");
  assert.equal(calls(), 0);
});

test("message summaries cache separately from the thread summary", async () => {
  const { deps, calls, prompts } = harness([message("m1"), message("m2")]);

  const thread = await getOrGenerateSummary(deps, { conversationID: "c1" });
  const single = await getOrGenerateSummary(deps, { conversationID: "c1", messageID: "m2" });
  assert.equal(thread.status, "ok");
  assert.equal(single.status, "ok");
  assert.equal(calls(), 2);
  assert.match(prompts[1]!, /25 words maximum/);
  assert.match(prompts[1]!, /latest state wins/);
  assert.match(prompts[1]!, /never present someone else's task as the reader's/);
  assert.match(prompts[1]!, /blocked on someone else/);
  assert.match(prompts[1]!, /No category labels/);
  assert.match(prompts[1]!, /Body of m2/);
  assert.doesNotMatch(prompts[1]!, /Body of m1/);

  const again = await getOrGenerateSummary(deps, { conversationID: "c1", messageID: "m2" });
  assert.equal(again.status, "ok");
  if (again.status !== "ok") return;
  assert.equal(again.cached, true);
  assert.equal(calls(), 2);
});

test("unavailable helper returns a typed result and caches nothing", async () => {
  const { deps, store } = harness([message("m1")]);
  deps.generate = async () => {
    throw new AppleIntelligenceUnavailableError("Apple Intelligence isn’t available on this Mac.");
  };

  const outcome = await getOrGenerateSummary(deps, { conversationID: "c1" });
  assert.equal(outcome.status, "unavailable");
  if (outcome.status !== "unavailable") return;
  assert.match(outcome.help, /isn’t available/);
  assert.equal(store.get("c1"), null);
});

test("generation failure returns an error result and caches nothing", async () => {
  const { deps, store } = harness([message("m1")]);
  deps.generate = async () => {
    throw new Error("Apple Intelligence timed out.");
  };

  const outcome = await getOrGenerateSummary(deps, { conversationID: "c1" });
  assert.equal(outcome.status, "error");
  if (outcome.status !== "error") return;
  assert.match(outcome.message, /timed out/);
  assert.equal(store.get("c1"), null);
});

test("empty threads and unknown messages return empty", async () => {
  const { deps } = harness([]);
  assert.equal((await getOrGenerateSummary(deps, { conversationID: "c1" })).status, "empty");

  const draftsOnly = harness([message("m1", { isDraft: true })]);
  assert.equal(
    (await getOrGenerateSummary(draftsOnly.deps, { conversationID: "c1" })).status,
    "empty",
  );

  const known = harness([message("m1")]);
  assert.equal(
    (await getOrGenerateSummary(known.deps, { conversationID: "c1", messageID: "nope" })).status,
    "empty",
  );

  const missing = harness([message("m1")]);
  missing.deps.loadThread = () => null;
  assert.equal((await getOrGenerateSummary(missing.deps, { conversationID: "gone" })).status, "empty");
});

test("concurrent calls for one thread share a single generation", async () => {
  const { deps } = harness([message("m1")]);
  let calls = 0;
  let release!: (value: GeneratedSummary) => void;
  deps.generate = () => {
    calls += 1;
    return new Promise<GeneratedSummary>((resolve) => {
      release = resolve;
    });
  };

  const first = getOrGenerateSummary(deps, { conversationID: "c1" });
  const second = getOrGenerateSummary(deps, { conversationID: "c1" });
  // Let both calls reach the generate step before releasing it.
  await new Promise((resolve) => setImmediate(resolve));
  release({ summary: "Shared." });

  const [a, b] = await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(a.status, "ok");
  assert.equal(b.status, "ok");
});

test("buildSummaryInput bounds long threads and hashes the exact input", () => {
  const long = "word ".repeat(4000);
  const messages = Array.from({ length: 30 }, (_, i) => message(`m${i}`, { body: long }));
  const input = buildSummaryInput(context(messages));
  assert.ok(input);
  assert.ok(input.prompt.length < 10_000, `prompt was ${input.prompt.length} chars`);
  assert.match(input.contentHash, /^[0-9a-f]{64}$/);

  const same = buildSummaryInput(context(messages));
  assert.equal(same?.contentHash, input.contentHash);

  const changed = buildSummaryInput(
    context([...messages, message("m30", { body: "One more thing." })]),
  );
  assert.notEqual(changed?.contentHash, input.contentHash);
});

test("store round-trips and drops a conversation's summaries", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(SUMMARY_SCHEMA);
  const store = new SummaryStore(db);
  store.put({
    conversationID: "c1",
    messageID: "",
    contentHash: "abc",
    summary: "Thread summary.",
    model: "apple-intelligence",
    generatedAt: NOW,
  });
  store.put({
    conversationID: "c1",
    messageID: "m1",
    contentHash: "def",
    summary: "Message summary.",
    model: "apple-intelligence",
    generatedAt: NOW,
  });
  store.put({
    conversationID: "c2",
    messageID: "",
    contentHash: "ghi",
    summary: "Other thread.",
    model: "apple-intelligence",
    generatedAt: NOW,
  });

  assert.equal(store.get("c1")?.summary, "Thread summary.");
  assert.equal(store.get("c1", "m1")?.summary, "Message summary.");

  // Upsert replaces in place.
  store.put({
    conversationID: "c1",
    messageID: "",
    contentHash: "xyz",
    summary: "Updated.",
    model: "apple-intelligence",
    generatedAt: NOW + 1,
  });
  assert.equal(store.get("c1")?.contentHash, "xyz");

  store.dropConversation("c1");
  assert.equal(store.get("c1"), null);
  assert.equal(store.get("c1", "m1"), null);
  assert.equal(store.get("c2")?.summary, "Other thread.");
});

test("ordinary messages with reaction metadata are summarizable; emoji reactions are not", async () => {
  const { deps, prompts } = harness([
    message("m1", { reaction: { sentTo: 1 } }),
    message("m2", { from: ME, reaction: { sentTo: 2, list: true } }),
    message("m3", { body: "👍", reaction: { emoji: "👍", to: "m1@example.com" } }),
  ]);

  const outcome = await getOrGenerateSummary(deps, { conversationID: "c1" });
  assert.equal(outcome.status, "ok");
  assert.equal(prompts.length, 1);
  assert.match(prompts[0]!, /Body of m1/);
  assert.match(prompts[0]!, /Body of m2/);
  assert.doesNotMatch(prompts[0]!, /👍/);
});

test("culled snippet bodies are never summarized", async () => {
  const culled = harness([message("m1", { isPartial: true, body: "snippet…" })]);
  assert.equal((await getOrGenerateSummary(culled.deps, { conversationID: "c1" })).status, "empty");
  assert.equal(culled.calls(), 0);
  const mixed = harness([
    message("m1", { isPartial: true, body: "old snippet…" }),
    message("m2", { body: "Full current body." }),
  ]);
  const outcome = await getOrGenerateSummary(mixed.deps, { conversationID: "c1" });
  assert.equal(outcome.status, "ok");
  assert.doesNotMatch(mixed.prompts[0]!, /old snippet/);
  assert.match(mixed.prompts[0]!, /Full current body/);
});

test("a force refresh does not join a stale in-flight run", async () => {
  const { deps } = harness([message("m1")]);
  let calls = 0;
  const releases: ((value: GeneratedSummary) => void)[] = [];
  deps.generate = () => {
    calls += 1;
    return new Promise<GeneratedSummary>((resolve) => releases.push(resolve));
  };
  const first = getOrGenerateSummary(deps, { conversationID: "c1" });
  const forced = getOrGenerateSummary(deps, { conversationID: "c1", force: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 2);
  releases[0]!({ summary: "First." });
  releases[1]!({ summary: "Forced." });
  const [a, b] = await Promise.all([first, forced]);
  assert.equal(a.status === "ok" && a.summary, "First.");
  assert.equal(b.status === "ok" && b.summary, "Forced.");
});

test("concurrent generations are capped", async () => {
  let running = 0;
  let peak = 0;
  const releases: (() => void)[] = [];
  const runs = Array.from({ length: 6 }, (_, i) => {
    const { deps } = harness([message("m1")]);
    deps.generate = () =>
      new Promise<GeneratedSummary>((resolve) => {
        running += 1;
        peak = Math.max(peak, running);
        releases.push(() => {
          running -= 1;
          resolve({ summary: `S${i}.` });
        });
      });
    return getOrGenerateSummary(deps, { conversationID: `cap-${i}` });
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(peak <= 2, `peak ${peak}`);
  while (releases.length) {
    releases.shift()!();
    await new Promise((resolve) => setImmediate(resolve));
  }
  const outcomes = await Promise.all(runs);
  assert.ok(outcomes.every((o) => o.status === "ok"));
});
