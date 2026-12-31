import assert from "node:assert/strict";
import test from "node:test";
import { parsePinnedByAccount, reconcilePins } from "./pinnedThreads.ts";
import { canonicalToMac, macToCanonical, mergeListValues } from "./settingsSyncMap.ts";

test("existing local pins migrate up when no synced entry exists", () => {
  const conversations = [
    { id: "a", pinnedAt: "2026-12-01T00:00:00.000Z" },
    { id: "b", pinnedAt: null },
  ];
  const result = reconcilePins(conversations, null);
  assert.deepEqual(result.seed, { items: [{ id: "a", pinnedAt: "2026-12-01T00:00:00.000Z" }], removed: [] });
  assert.deepEqual(result.mainWrites, []);
});

test("synced pin applies to a thread the main cache has unpinned", () => {
  const result = reconcilePins(
    [{ id: "a", pinnedAt: null }],
    { items: [{ id: "a", pinnedAt: "2026-12-30T00:00:00.000Z" }], removed: [] },
  );
  assert.equal(result.conversations[0].pinnedAt, "2026-12-30T00:00:00.000Z");
  assert.deepEqual(result.mainWrites, [{ id: "a", pinned: true }]);
});

test("newer unpin tombstone wins over an older local pin", () => {
  const result = reconcilePins(
    [{ id: "a", pinnedAt: "2026-12-01T00:00:00.000Z" }],
    { items: [], removed: [{ id: "a", at: "2026-12-30T00:00:00.000Z" }] },
  );
  assert.equal(result.conversations[0].pinnedAt, null);
  assert.deepEqual(result.mainWrites, [{ id: "a", pinned: false }]);
});

test("re-pin after unpin wins by pinnedAt in list merge", () => {
  const merged = mergeListValues(
    { items: [{ id: "a", pinnedAt: "2026-12-31T00:00:00.000Z" }], removed: [] },
    { items: [], removed: [{ id: "a", at: "2026-12-30T00:00:00.000Z" }] },
  );
  assert.deepEqual(merged.items.map((item) => item.id), ["a"]);
});

test("pins sync as an account-scoped canonical row and round-trip", () => {
  const snapshot = {
    "z8l.pinnedThreads": JSON.stringify({
      "ryan@example.com": { items: [{ id: "a", pinnedAt: "2026-12-30T00:00:00.000Z" }], removed: [{ id: "b", at: "2026-12-29T00:00:00.000Z" }] },
      "other@example.com": { items: [{ id: "z", pinnedAt: "2026-12-30T00:00:00.000Z" }], removed: [] },
    }),
  };
  const rows = macToCanonical(snapshot, { accountEmail: "ryan@example.com" });
  const row = rows.find((r) => r.setting_key === "threads.pinned");
  assert.equal(row?.scope, "account:ryan@example.com");
  assert.deepEqual((row?.value as { items: unknown[] }).items, [{ id: "a", pinnedAt: "2026-12-30T00:00:00.000Z" }]);

  const applied = canonicalToMac(
    { scope: "account:ryan@example.com", setting_key: "threads.pinned", value: { items: [{ id: "c", pinnedAt: "2026-12-31T00:00:00.000Z" }], removed: [] } },
    snapshot,
    { accountEmail: "ryan@example.com" },
  );
  const byAccount = parsePinnedByAccount(applied.writes[0].value);
  assert.deepEqual(byAccount["ryan@example.com"].items.map((i) => i.id).sort(), ["a", "c"]);
  assert.deepEqual(byAccount["other@example.com"].items.map((i) => i.id), ["z"]);
});
