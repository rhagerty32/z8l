import assert from "node:assert/strict";
import test from "node:test";
import {
  affinityMultiplier, clickMultiplier, decayedClickWeight, engagementMultiplier,
  groupThreads, recencyMultiplier, type ScoredChunk,
} from "./group.ts";

const NOW = Date.UTC(2026, 11, 29);
function chunk(partial: Partial<ScoredChunk>): ScoredChunk {
  return {
    id: 1, threadId: "t1", conversationId: "c1", docId: 1, score: 1, sentAt: NOW,
    source: "email", automated: false, matchedBy: "exact", ...partial,
  };
}

test("recency decay halves at 180 days and floors", () => {
  assert.equal(recencyMultiplier(NOW, NOW), 1);
  assert.ok(Math.abs(recencyMultiplier(NOW - 180 * 86_400_000, NOW) - 0.55) < 0.06);
  assert.equal(recencyMultiplier(NOW - 3650 * 86_400_000, NOW), 0.55);
});

test("engagement, affinity and click multipliers are bounded", () => {
  assert.equal(engagementMultiplier(" INBOX STARRED "), 1.15);
  assert.equal(engagementMultiplier(" INBOX "), 1);
  assert.equal(affinityMultiplier(1), 1);
  assert.ok(affinityMultiplier(100) > 1.2 && affinityMultiplier(100000) <= 1.3);
  assert.equal(clickMultiplier(0), 1);
  assert.ok(clickMultiplier(100) <= 1.45);
  assert.ok(Math.abs(decayedClickWeight(NOW - 90 * 86_400_000, NOW) - 0.5) < 1e-9);
});

test("signals reorder equal-score threads: recent, known sender, clicked wins", () => {
  const old = chunk({ id: 1, threadId: "old", conversationId: "cold", sentAt: NOW - 720 * 86_400_000, fromAddr: "stranger@x.com" });
  const fresh = chunk({ id: 2, threadId: "new", conversationId: "cnew", sentAt: NOW, fromAddr: "dakota@x.com", labelIds: " INBOX STARRED " });
  const hits = groupThreads([old, fresh], {
    limit: 10,
    signals: {
      now: NOW,
      senderInbound: new Map([["dakota@x.com", 80]]),
      threadClicks: new Map([["new", 2]]),
    },
  });
  assert.equal(hits[0]!.gmailThreadId, "new");
  // Without signals the tie breaks on recency only, scores stay equal-ish.
  const plain = groupThreads([old, fresh], { limit: 10 });
  assert.equal(plain[0]!.score, plain[1]!.score);
});

test("named sender boost is bounded and never filters others out", () => {
  const named = chunk({ id: 1, threadId: "named", conversationId: "cn", fromAddr: "dakota@x.com" });
  const other = chunk({ id: 2, threadId: "other", conversationId: "co", fromAddr: "stranger@x.com" });
  const hits = groupThreads([other, named], {
    limit: 10,
    signals: { now: NOW, namedSenders: new Set(["dakota@x.com"]) },
  });
  assert.equal(hits.length, 2);
  assert.equal(hits[0]!.gmailThreadId, "named");
  assert.ok(Math.abs(hits[0]!.score / hits[1]!.score - 1.5) < 1e-9);
});
