import assert from "node:assert/strict";
import test from "node:test";
import type { Conversation, Message } from "../types.ts";
import { indexPassSettled, localIndexActivity, normalizeClickFromAddr, type Hit } from "./port.ts";
import { readFileSync } from "node:fs";
import { localFirstIds, mergeAfter } from "./remoteMerge.ts";
import { stableMerge, toLocalMail } from "./toPaletteMail.ts";

const hit = (conversationId: string, extra: Partial<Hit> = {}): Hit => ({
  conversationId,
  gmailThreadId: `g-${conversationId}`,
  score: 1,
  matchedBy: "exact",
  sentAt: 0,
  source: "email",
  ...extra,
});
const convo = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...extra }) as unknown as Conversation;

test("toLocalMail keeps rank order, collects uncached hits and applies pinned/snoozed post-filters", () => {
  const conversations = [convo("a"), convo("b", { pinnedAt: 5 }), convo("c")];
  const hits = [hit("c"), hit("x"), hit("b"), hit("a")];
  const all = toLocalMail(conversations, hits, undefined, () => false);
  assert.deepEqual(all.conversations.map((e) => e.conversation.id), ["c", "b", "a"]);
  assert.deepEqual(all.uncached, ["g-x"]);
  const pinned = toLocalMail(conversations, hits, { pinned: true }, () => false);
  assert.deepEqual(pinned.conversations.map((e) => e.conversation.id), ["b"]);
  assert.deepEqual(pinned.uncached, []);
  const snoozed = toLocalMail(conversations, hits, { snoozed: true }, (id) => id === "a");
  assert.deepEqual(snoozed.conversations.map((e) => e.conversation.id), ["a"]);
});

test("stableMerge keeps the row under the cursor where it was when final results replace exact", () => {
  const exact = [hit("a"), hit("b"), hit("c")];
  const final = [hit("d", { matchedBy: "semantic" }), hit("b", { matchedBy: "both" }), hit("a"), hit("e")];
  assert.deepEqual(stableMerge(exact, final, null).map((h) => h.conversationId), ["d", "b", "a", "e"]);
  const merged = stableMerge(exact, final, "b");
  assert.deepEqual(merged.map((h) => h.conversationId), ["a", "b", "d", "e"]);
  assert.equal(merged[1]!.matchedBy, "both");
});

test("mergeAfter puts local ids first and appends Gmail's without duplicates", () => {
  assert.deepEqual(mergeAfter(["a", "b"], ["b", "c", "a", "d"]), ["a", "b", "c", "d"]);
  assert.deepEqual(mergeAfter([], ["x"]), ["x"]);
});

test("the sidebar index bar is a percentage of the mailbox, and stays hidden for a small catch-up", () => {
  const base = {
    type: "capabilities" as const,
    fts: true,
    semantic: false,
    recentPassComplete: false,
    backfillDone: false,
    threadsIndexed: 158,
    threadsGoal: 4200,
    chunksEmbedded: 209,
    chunksTotal: 209,
  };
  assert.equal(localIndexActivity({ ...base, fts: false }), null);
  assert.equal(localIndexActivity(base)?.percent, 3);
  assert.equal(localIndexActivity({ ...base, threadsIndexed: 4100, threadsGoal: 4200 }), null, "100 threads left is background work");
  assert.equal(localIndexActivity({ ...base, threadsIndexed: 4099, threadsGoal: 4200 })?.percent, 97);
  assert.equal(localIndexActivity({ ...base, threadsIndexed: 14673, threadsGoal: 14674, backfillDone: false }), null, "one new email does not show the bar");
  assert.equal(localIndexActivity({ ...base, backfillDone: true, recentPassComplete: true }), null);
  const embedding = localIndexActivity({ ...base, backfillDone: true, recentPassComplete: true, threadsIndexed: 4200, chunksEmbedded: 50, chunksTotal: 200 });
  assert.equal(embedding?.percent, 25);
  assert.equal(localIndexActivity({ ...base, backfillDone: true, recentPassComplete: true, threadsIndexed: 4200, chunksEmbedded: 150, chunksTotal: 200 }), null);
});

test("the complete state waits until the pass is finished, not until the indexer catches the mail stored so far", () => {
  const base = {
    type: "capabilities" as const,
    fts: true,
    semantic: false,
    recentPassComplete: false,
    backfillDone: false,
    threadsIndexed: 900,
    threadsGoal: 1000,
    chunksEmbedded: 0,
    chunksTotal: 0,
  };
  assert.equal(indexPassSettled(base), false, "an open pass is still indexing");
  assert.equal(indexPassSettled({ ...base, threadsIndexed: 990, threadsGoal: 1000 }), false, "100 threads left is not complete");
  assert.equal(indexPassSettled({ ...base, fts: false, backfillDone: true }), false);
  assert.equal(indexPassSettled({ ...base, backfillDone: true, recentPassComplete: true, threadsIndexed: 1000 }), true);
  assert.equal(
    indexPassSettled({ ...base, backfillDone: true, recentPassComplete: true, threadsIndexed: 1000, chunksEmbedded: 50, chunksTotal: 200 }),
    false,
    "a large embedding backlog is still work",
  );
});

test("localFirstIds is a no-op when the local index isn't connected (Gmail search unchanged)", async () => {
  assert.deepEqual(await localFirstIds("revenue share", () => [], () => false), []);
});

test("toLocalMail drops cached rendererMatch hits that fail mailMatches when the query is passed", () => {
  const starred = convo("a", {
    mailbox: "inbox",
    inboxTab: "primary",
    subject: "Q4 offsite",
    participantEmails: [],
    lastMessageAt: "2026-10-20T12:00:00.000Z",
    unread: false,
    localTitle: null,
    pinnedAt: null,
    starred: true,
  });
  const plain = convo("b", {
    mailbox: "inbox",
    inboxTab: "primary",
    subject: "Q4 offsite",
    participantEmails: [],
    lastMessageAt: "2026-10-20T12:00:00.000Z",
    unread: false,
    localTitle: null,
    pinnedAt: null,
  });
  const conversations = [starred, plain];
  const hits = [hit("a"), hit("b"), hit("x")];
  const messages: Record<string, Message[]> = { a: [], b: [] };
  // Without the matcher input, rendererMatch hits are unvalidated and dropped.
  const kept = toLocalMail(conversations, hits, { rendererMatch: true }, () => false);
  assert.deepEqual(kept.conversations.map((e) => e.conversation.id), []);
  assert.deepEqual(kept.uncached, ["g-x"]);
  const filtered = toLocalMail(conversations, hits, { rendererMatch: true }, () => false, {
    query: "is:starred",
    messages,
    people: {},
    labels: [],
    selfEmails: [],
  });
  assert.deepEqual(filtered.conversations.map((e) => e.conversation.id), ["a"]);
  assert.deepEqual(filtered.uncached, ["g-x"]);
});

test("click feedback carries the bare sender address the ranking signal joins on", () => {
  assert.equal(normalizeClickFromAddr("Dakota@X.com"), "dakota@x.com");
  assert.equal(normalizeClickFromAddr("Dakota Turner <Dakota@X.com>"), "dakota@x.com");
  assert.equal(normalizeClickFromAddr("  dakota@x.com "), "dakota@x.com");
  assert.equal(normalizeClickFromAddr("Dakota Turner"), undefined);
  assert.equal(normalizeClickFromAddr(""), undefined);
  assert.equal(normalizeClickFromAddr(null), undefined);
  // Both palette click sites must populate fromAddr, or search_clicks
  // stores '' and the sender-click signal can never fire.
  const palette = readFileSync(new URL("../components/CommandPalette.tsx", import.meta.url), "utf8");
  const sites = palette.match(/sendLocalClick\(\{[\s\S]*?\}\);/g) ?? [];
  assert.equal(sites.length, 2);
  for (const site of sites) assert.match(site, /fromAddr:/);
  assert.match(sites[0]!, /paletteSender\(row\.item\.conversation/);
  assert.match(sites[1]!, /fromAddr: cite\.fromAddr/);
});
