import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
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

const { GO_HINT_IDLE_MS, GO_TARGETS, goAction, goSequenceParts, goTargetLabel, matchGoTarget, visibleGoTargets } =
  await import("./goTo.ts");
const { SHORTCUTS, formatShortcut } = await import("./shortcuts.ts");

const z8l = {
  inboxSortMode: "z8l" as const,
  waitingEnabled: true,
  legacySentMailbox: true,
};

test("M is not a go-to second key", () => {
  assert.equal(
    GO_TARGETS.some((target) => target.key === "m"),
    false,
  );
  assert.equal(matchGoTarget("m", z8l), null);
  assert.equal(matchGoTarget("M", z8l), null);
});

test("go to sequences use one second key each", () => {
  const keys = visibleGoTargets(z8l).map((target) => target.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.deepEqual(
    keys,
    ["i", "u", "w", "t", "f", "p", "s", "d", "a", "j", "x", "z", "c", ","],
  );
});

test("G then I opens Inbox, G then S opens Sent, G then comma opens Settings", () => {
  const inbox = matchGoTarget("I", z8l);
  const sent = matchGoTarget("s", z8l);
  const settings = matchGoTarget(",", z8l);
  assert.equal(inbox?.id, "inbox");
  assert.equal(sent?.id, "sent");
  assert.equal(settings?.id, "settings");
  assert.deepEqual(goAction(inbox!, z8l), { kind: "nav", nav: { kind: "tab", tab: "primary" } });
  assert.deepEqual(goAction(sent!, z8l), { kind: "nav", nav: { kind: "mailbox", mailbox: "sent" } });
  assert.deepEqual(goAction(settings!, z8l), { kind: "settings" });
  assert.equal(goTargetLabel(inbox!, "z8l"), "Inbox");
  assert.equal(goTargetLabel(inbox!, "gmail"), "Inbox");
});

test("Sent and Waiting drop out of the list when those mailboxes are hidden", () => {
  const hidden = visibleGoTargets({
    inboxSortMode: "z8l",
    waitingEnabled: false,
    legacySentMailbox: false,
  });
  assert.equal(
    hidden.some((target) => target.id === "sent" || target.id === "waiting"),
    false,
  );
  assert.equal(matchGoTarget("s", { inboxSortMode: "z8l", waitingEnabled: true, legacySentMailbox: false }), null);
});

test("go hint closes after a short idle pause", () => {
  assert.equal(GO_HINT_IDLE_MS, 1500);
});

test("Snoozed and Scheduled are G chords, not a second bare letter", () => {
  assert.equal(GO_TARGETS.find((target) => target.id === "snoozed")?.shortcut, "goSnoozed");
  assert.equal(GO_TARGETS.find((target) => target.id === "scheduled")?.shortcut, "goScheduled");
  const snoozed = SHORTCUTS.find((item) => item.id === "goSnoozed");
  const scheduled = SHORTCUTS.find((item) => item.id === "goScheduled");
  assert.equal(snoozed?.section, "go");
  assert.equal(scheduled?.section, "go");
  assert.equal(snoozed?.default.key, "");
  assert.equal(scheduled?.default.key, "");
  assert.equal(/Ctrl|Windows/i.test(`${snoozed?.description} ${scheduled?.description}`), false);
});

test("sequence keycaps stay Mac glyphs", () => {
  assert.deepEqual(goSequenceParts({ key: "g" }, "i"), ["G", "I"]);
  assert.deepEqual(goSequenceParts({ key: "g" }, "s"), ["G", "S"]);
  assert.deepEqual(goSequenceParts({ key: "g" }, ","), ["G", ","]);
  assert.deepEqual(goSequenceParts({ key: "" }, "i"), []);
  const go = SHORTCUTS.find((item) => item.id === "openGo");
  assert.ok(go);
  assert.equal(go.default.key, "g");
  assert.equal(formatShortcut(go.default), "G");
  assert.equal(/Ctrl|Windows/i.test(go.description), false);
  assert.equal(GO_TARGETS.some((target) => /Ctrl|Windows/i.test(target.key)), false);
});
