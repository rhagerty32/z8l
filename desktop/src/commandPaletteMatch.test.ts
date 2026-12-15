import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
try {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  });
} catch {
  // Another suite already installed a localStorage mock.
}

const { fuzzyMatch, mailRowScore, paletteContextLabel, readPaletteRecent, recentRank, rememberPaletteCommand, scoreFields } = await import(
  "./commandPaletteMatch.ts"
);

test("context header names one subject and counts a selection", () => {
  assert.equal(paletteContextLabel(1, "Q4 offsite"), "Q4 offsite");
  assert.equal(paletteContextLabel(3, "Q4 offsite"), "3 threads");
  assert.equal(paletteContextLabel(1, "  "), "This thread");
});

test("abbreviations and partial words find commands", () => {
  const message = fuzzyMatch("New message", "nm");
  assert.ok(message);
  assert.deepEqual(message.indexes, [0, 4]);

  const unread = fuzzyMatch("Go to Unread", "gtu");
  assert.ok(unread);
  assert.ok(unread.score > (fuzzyMatch("Go to Archive", "gtu")?.score ?? 0));

  const archive = scoreFields(
    [
      { text: "Archive", weight: 1, highlight: true },
      { text: "done archive", weight: 0.9 },
    ],
    "arch",
  );
  assert.ok(archive);
  assert.deepEqual(archive.indexes, [0, 1, 2, 3]);

  assert.equal(fuzzyMatch("Archive", "zzzz"), null);
  assert.equal(fuzzyMatch("Mute notifications", "nm"), null);
  assert.equal(fuzzyMatch("Remind me later", "nm"), null);
  assert.equal(fuzzyMatch("Go to Archive", "gtu"), null);
  const named = scoreFields(
    [
      { text: "New message", weight: 1, highlight: true },
      { text: "compose write new mail nm", weight: 0.9 },
    ],
    "nm",
  );
  assert.ok(named);
  assert.deepEqual(named.indexes, [0, 4]);
});

test("alias text still matches when the title does not", () => {
  const hit = scoreFields(
    [
      { text: "Refresh", weight: 1, highlight: true },
      { text: "sync reload", weight: 0.9 },
    ],
    "sync",
  );
  assert.ok(hit);
  assert.deepEqual(hit.indexes, []);
  assert.equal(scoreFields([{ text: "Refresh", weight: 1, highlight: true }], "zzzz-no-match"), null);
});

test("recent commands stay newest-first and capped", () => {
  localStorage.removeItem("z8l.commandPaletteRecent");
  assert.deepEqual(readPaletteRecent(), []);
  rememberPaletteCommand("compose");
  rememberPaletteCommand("archive-thread");
  rememberPaletteCommand("compose");
  assert.deepEqual(readPaletteRecent(), ["compose", "archive-thread"]);
  for (const id of ["a", "b", "c", "d", "e"]) rememberPaletteCommand(id);
  assert.deepEqual(readPaletteRecent(), ["e", "d", "c", "b"]);
});

test("equal title matches share a score and a body-only list keeps rank order", () => {
  assert.equal(mailRowScore(58, 0, true), mailRowScore(58, 4, true));
  assert.ok(mailRowScore(58, 0, true) > mailRowScore(0, 1, true));
  assert.ok(mailRowScore(0, 0, true) > mailRowScore(0, 1, true));
  assert.equal(mailRowScore(0, 0, false), 40);
  assert.ok(mailRowScore(0, 0, false) > mailRowScore(0, 1, false));
});

test("recentRank puts the latest command first and unseen commands last", () => {
  const recent = ["archive-thread", "compose"];
  assert.equal(recentRank(recent, "archive-thread"), 0);
  assert.equal(recentRank(recent, "compose"), 1);
  assert.equal(recentRank(recent, "pin-thread"), 2);
  assert.equal(recentRank([], "compose"), 0);
});
