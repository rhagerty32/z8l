import assert from "node:assert/strict";
import test from "node:test";
import {
  forgetComposeDraft,
  listComposeDrafts,
  mergeComposeDraftLists,
  saveComposeDraft,
  setComposeDraftAccount,
  type StoredComposeDraft,
} from "./composeDrafts.ts";
import { beginDraftSend, destroyDraftIntent, finishDraftSend } from "./destroyDraftIntent.ts";
import {
  addDraftTombstone,
  clearDraftTombstones,
  draftTombstoned,
  peekGmailDraftLink,
  putGmailDraftLink,
  setDraftLinkAccount,
} from "./gmailDraftLinks.ts";
import { createReplyDraftStore } from "./replyDrafts.ts";

// In-memory localStorage for the account-scoped stores.
const backing = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => backing.get(key) ?? null,
  setItem: (key: string, value: string) => void backing.set(key, value),
  removeItem: (key: string) => void backing.delete(key),
};

const compose = (body: string) => ({
  to: "a@example.com",
  toEmails: ["a@example.com"],
  cc: [],
  bcc: [],
  subject: "Hi",
  body,
  attachments: [],
});

test("tombstones stop resurrection by id, across keys, until TTL", () => {
  setDraftLinkAccount("tomb@example.com");
  addDraftTombstone({ key: "thread-1", draftId: "d1", gmailMessageID: "m1", reason: "sent", now: 1000 });
  assert.equal(draftTombstoned("thread-1", { gmailMessageID: "m1" }, 2000), true);
  assert.equal(draftTombstoned("compose:open", { draftId: "d1" }, 2000), true, "same draft, other key");
  assert.equal(draftTombstoned("thread-1", { gmailMessageID: "m-new" }, 2000), false, "new draft is not the sent one");
  assert.equal(
    draftTombstoned("thread-1", { gmailMessageID: "m1" }, 1000 + 31 * 24 * 60 * 60 * 1000),
    false,
    "TTL expires",
  );
  // Typing again clears id-less tombstones but never the id tombstone.
  addDraftTombstone({ key: "thread-2", reason: "cleared", now: 1000 });
  assert.equal(draftTombstoned("thread-2", {}, 2000), true);
  clearDraftTombstones("thread-2", 2000);
  assert.equal(draftTombstoned("thread-2", {}, 2000), false);
  clearDraftTombstones("thread-1", 2000);
  assert.equal(draftTombstoned("thread-1", { gmailMessageID: "m1" }, 2000), true);
});

test("fault: account switch scopes links and parked compose drafts", () => {
  setDraftLinkAccount("first@example.com");
  setComposeDraftAccount("first@example.com");
  putGmailDraftLink("thread-a", { draftId: "da", gmailMessageID: "ma", fingerprint: "fp", baseHash: "base" });
  saveComposeDraft("local-draft:acct-a", compose("<p>for first</p>"));
  assert.equal(peekGmailDraftLink("thread-a")?.draftId, "da");
  assert.equal(listComposeDrafts().some((row) => row.id === "local-draft:acct-a"), true);

  setDraftLinkAccount("second@example.com");
  setComposeDraftAccount("second@example.com");
  assert.equal(peekGmailDraftLink("thread-a"), undefined, "no link leak across accounts");
  assert.equal(listComposeDrafts().some((row) => row.id === "local-draft:acct-a"), false);
  saveComposeDraft("local-draft:acct-b", compose("<p>for second</p>"));

  setDraftLinkAccount("first@example.com");
  setComposeDraftAccount("first@example.com");
  assert.equal(peekGmailDraftLink("thread-a")?.baseHash, "base");
  assert.equal(listComposeDrafts().some((row) => row.id === "local-draft:acct-a"), true);
  assert.equal(listComposeDrafts().some((row) => row.id === "local-draft:acct-b"), false);
  forgetComposeDraft("local-draft:acct-a");
});

test("reply drafts are account-scoped and migrate legacy rows once", () => {
  const data = new Map<string, string>();
  data.set("z8l.replyDrafts.v1", JSON.stringify({ t1: { html: "<p>legacy</p>", at: Date.now() } }));
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const store = createReplyDraftStore({ storage });
  store.setAccount("first@example.com");
  assert.equal(store.get("t1"), "<p>legacy</p>", "first account claims legacy drafts");
  assert.equal(data.has("z8l.replyDrafts.v1"), false, "legacy key claimed, not copied");
  store.edit("t2", "<p>first only</p>");
  store.setAccount("second@example.com");
  assert.equal(store.get("t1"), "");
  assert.equal(store.get("t2"), "");
  store.setAccount("first@example.com");
  assert.equal(store.get("t2"), "<p>first only</p>");
});

test("pop-out window writes merge instead of rewriting the whole map stale", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const main = createReplyDraftStore({ storage });
  const popout = createReplyDraftStore({ storage });
  main.edit("t-main", "<p>main window</p>");
  popout.edit("t-pop", "<p>pop-out</p>");
  // Neither write erased the other window's draft.
  const stored = JSON.parse(data.get("z8l.replyDrafts.v1")!) as Record<string, { html: string }>;
  assert.equal(stored["t-main"]?.html, "<p>main window</p>");
  assert.equal(stored["t-pop"]?.html, "<p>pop-out</p>");
  // Storage-event reload adopts the other window's rows.
  main.reloadExternal();
  assert.equal(main.get("t-pop"), "<p>pop-out</p>");
  // CAS: external write refuses to clobber edits made during an await.
  assert.equal(main.setIfUnchanged("t-main", "<p>stale base</p>", "<p>AI</p>"), false);
  assert.equal(main.get("t-main"), "<p>main window</p>");
  assert.equal(main.setIfUnchanged("t-main", "<p>main window</p>", "<p>AI</p>"), true);
});

test("compose list merge keeps other-window rows and honors deletes", () => {
  const row = (id: string, savedAt: string): StoredComposeDraft => ({
    id,
    savedAt,
    compose: compose(`<p>${id}</p>`),
  });
  const merged = mergeComposeDraftLists(
    [row("a", "2026-01-01"), row("b", "2026-01-02")],
    [row("b", "2026-01-03"), row("c", "2026-01-04")],
    new Set(["a"]),
  );
  assert.deepEqual(
    merged.map((item) => item.id),
    ["c", "b"],
  );
});

test("fault: undo after schedule resumes sync and can schedule again", () => {
  setDraftLinkAccount("undo@example.com");
  putGmailDraftLink("thread-u", { draftId: "du", gmailMessageID: "mu", fingerprint: "fp", baseHash: "base" });
  beginDraftSend(["thread-u"], { draftIds: ["du"], messageIDs: ["mu"] }, "scheduled");
  finishDraftSend(["thread-u"], true);
  assert.equal(peekGmailDraftLink("thread-u"), undefined, "link forgotten once scheduled");
  assert.equal(draftTombstoned("thread-u", { gmailMessageID: "mu" }), true);
  // Undo: tombstones clear for the composer, sync resumes, and a fresh
  // capture for re-scheduling sees the restored draft.
  clearDraftTombstones("thread-u");
  putGmailDraftLink("thread-u", { draftId: "du", gmailMessageID: "mu", fingerprint: "", baseHash: "" });
  const candidates = destroyDraftIntent({ key: "thread-u", reason: "deleted", skipDelete: true });
  assert.deepEqual(candidates.draftIds, ["du"]);
});
