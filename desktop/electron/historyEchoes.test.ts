import assert from "node:assert/strict";
import test from "node:test";
import type { GmailHistoryRecord } from "./gmailApi.js";
import { changedThreadIDs, classifyHistoryThreads, ECHO_TTL_MS, missingThreadAction, WriteEchoes } from "./historyEchoes.js";

const ref = (id: string, threadId: string) => ({ id, threadId });
const removed = (id: string, threadId: string, labelIds: string[]): GmailHistoryRecord => ({
  messages: [ref(id, threadId)],
  labelsRemoved: [{ message: ref(id, threadId), labelIds }],
});

test("without echoes every mentioned thread is changed, in first-seen order", () => {
  const records: GmailHistoryRecord[] = [
    removed("m1", "t1", ["INBOX"]),
    { messages: [ref("m2", "t2")], messagesAdded: [{ message: ref("m2", "t2") }] },
    removed("m3", "t1", ["INBOX"]),
  ];
  assert.deepEqual(changedThreadIDs(records), ["t1", "t2"]);
});

test("our own archive coming back through history is not re-read", () => {
  const echoes = new WriteEchoes();
  echoes.note(["t1", "t2"], [], ["INBOX"], 1000);
  const records = [removed("m1", "t1", ["INBOX"]), removed("m2", "t2", ["INBOX"])];
  assert.deepEqual(changedThreadIDs(records, echoes, 2000), []);
});

test("a different label change on the same thread is still read", () => {
  const echoes = new WriteEchoes();
  echoes.note(["t1"], [], ["INBOX"], 1000);
  const records = [removed("m1", "t1", ["INBOX", "UNREAD"]), { labelsAdded: [{ message: ref("m1", "t1"), labelIds: ["STARRED"] }] }];
  assert.deepEqual(changedThreadIDs(records, echoes, 2000), ["t1"]);
});

test("a new message on a thread we just archived is never an echo", () => {
  const echoes = new WriteEchoes();
  echoes.note(["t1"], [], ["INBOX"], 1000);
  const records: GmailHistoryRecord[] = [
    removed("m1", "t1", ["INBOX"]),
    { messages: [ref("m9", "t1")], messagesAdded: [{ message: ref("m9", "t1") }] },
  ];
  assert.deepEqual(changedThreadIDs(records, echoes, 2000), ["t1"]);
});

test("added and removed are tracked separately", () => {
  const echoes = new WriteEchoes();
  echoes.note(["t1"], ["SPAM"], ["INBOX"], 1000);
  assert.equal(echoes.isEcho("added", "t1", ["SPAM"], 1500), true);
  assert.equal(echoes.isEcho("removed", "t1", ["SPAM"], 1500), false);
  assert.equal(echoes.isEcho("removed", "t1", ["INBOX"], 1500), true);
  assert.equal(echoes.isEcho("added", "other", ["SPAM"], 1500), false);
});

test("there is no wildcard: a trash note suppresses nothing it cannot enumerate", () => {
  const echoes = new WriteEchoes();
  echoes.note(["t1"], ["*"], ["*"], 1000);
  const records: GmailHistoryRecord[] = [
    { labelsAdded: [{ message: ref("m1", "t1"), labelIds: ["TRASH"] }], labelsRemoved: [{ message: ref("m1", "t1"), labelIds: ["INBOX", "UNREAD"] }] },
  ];
  // Re-reading once is the safe failure; swallowing an external move-to-inbox
  // for the whole TTL was the bug.
  assert.deepEqual(changedThreadIDs(records, echoes, 2000), ["t1"]);
  assert.equal(echoes.size, 0);
});

test("an echo expires, and an entry with no label list is never treated as one", () => {
  const echoes = new WriteEchoes();
  echoes.note(["t1"], [], ["INBOX"], 1000);
  assert.equal(echoes.isEcho("removed", "t1", ["INBOX"], 1000 + ECHO_TTL_MS + 1), false);
  assert.equal(echoes.isEcho("removed", "t1", undefined, 1500), false);
  assert.equal(echoes.isEcho("removed", "t1", [], 1500), false);
});

test("a record with only a bare messages list still counts, so older response shapes keep working", () => {
  assert.deepEqual(changedThreadIDs([{ messages: [ref("m1", "t1")] }]), ["t1"]);
});

test("a send that history records as a SENT label still has to be on the fetched thread", () => {
  const added = classifyHistoryThreads([{ messagesAdded: [{ message: ref("m-new", "t1") }] }]);
  assert.deepEqual(added[0]?.requireMessageIDs, ["m-new"]);
  const labeled = classifyHistoryThreads([
    { labelsAdded: [{ message: ref("m-sent", "t1"), labelIds: ["SENT"] }] },
  ]);
  assert.deepEqual(labeled[0]?.requireMessageIDs, ["m-sent"]);
  const deleted = classifyHistoryThreads([
    { messagesAdded: [{ message: ref("m-new", "t1") }] },
    { messagesDeleted: [{ message: ref("m-new", "t1") }] },
  ]);
  assert.deepEqual(deleted[0]?.requireMessageIDs, []);
});

test("a message added to a thread this mailbox does not have yet is retried when the fetch misses", () => {
  const records: GmailHistoryRecord[] = [{ messagesAdded: [{ message: ref("m1", "t-new") }] }];
  assert.equal(classifyHistoryThreads(records)[0]?.fate, "land");
  assert.equal(missingThreadAction("land", false), "retry");
  assert.equal(missingThreadAction("land", true), "remove");
});

test("a delete is the last word, and a later add brings the thread back", () => {
  const deleted = classifyHistoryThreads([
    { messagesAdded: [{ message: ref("m1", "t1") }] },
    { messagesDeleted: [{ message: ref("m1", "t1") }] },
  ]);
  assert.equal(deleted[0]?.fate, "gone");
  assert.equal(missingThreadAction("gone", false), "remove");
  const addedAgain = classifyHistoryThreads([
    { messagesDeleted: [{ message: ref("m1", "t1") }] },
    { messagesAdded: [{ message: ref("m2", "t1") }] },
  ]);
  assert.equal(addedAgain[0]?.fate, "land");
});

test("a label change on an unknown thread is not parked, and a bare history row still has to land", () => {
  assert.equal(missingThreadAction("touch", false), "skip");
  assert.equal(missingThreadAction(undefined, false), "retry");
  assert.equal(classifyHistoryThreads([{ messages: [ref("m1", "t1")] }])[0]?.fate, "land");
});

test("old entries are pruned when new ones are noted", () => {
  const echoes = new WriteEchoes();
  echoes.note(["old"], [], ["INBOX"], 0);
  echoes.note(["new"], [], ["INBOX"], ECHO_TTL_MS + 10);
  assert.equal(echoes.size, 1);
});

test("countReceivedMessages counts only new incoming mail", async () => {
  const { countReceivedMessages } = await import("./historyEchoes.js");
  const added = (id: string, labelIds?: string[]) => ({ messagesAdded: [{ message: { id, threadId: "t", labelIds } }] });
  assert.equal(
    countReceivedMessages([
      added("m1", ["INBOX", "UNREAD"]),
      added("m1", ["INBOX"]), // duplicate record
      added("m2", ["SENT"]),
      added("m3", ["DRAFT"]),
      added("m4", ["SPAM"]),
      added("m5", ["TRASH"]),
      added("m6"), // no labels reported: counts
      { labelsAdded: [{ message: { id: "m7", threadId: "t" }, labelIds: ["INBOX"] }] },
      { messages: [{ id: "m8", threadId: "t" }] },
    ]),
    2,
  );
  assert.equal(countReceivedMessages([]), 0);
});

test("an echo is consumed by the batch that matched it; the same change later is external", () => {
  const echoes = new WriteEchoes();
  echoes.note(["t1"], [], ["INBOX"], 1000);
  // One write echoes once per message: both records in the batch suppress.
  const batch = [removed("m1", "t1", ["INBOX"]), removed("m2", "t1", ["INBOX"])];
  assert.deepEqual(changedThreadIDs(batch, echoes, 2000), []);
  // A later external archive of the same thread is re-read, not swallowed.
  assert.deepEqual(changedThreadIDs([removed("m1", "t1", ["INBOX"])], echoes, 3000), ["t1"]);
});

test("per-message echoes only suppress the messages the write touched", () => {
  const echoes = new WriteEchoes();
  echoes.noteMessages("t1", ["m1"], [], ["UNREAD"], 1000);
  assert.equal(echoes.isEcho("removed", "t1", ["UNREAD"], 1500, "m1"), true);
  assert.equal(echoes.isEcho("removed", "t1", ["UNREAD"], 1500, "m2"), false);
  assert.deepEqual(changedThreadIDs([removed("m2", "t1", ["UNREAD"])], echoes, 1500), ["t1"]);
  assert.deepEqual(changedThreadIDs([removed("m1", "t1", ["UNREAD"])], echoes, 1600), []);
});

test("consumeEcho removes only the matched labels", () => {
  const echoes = new WriteEchoes();
  echoes.note(["t1"], ["STARRED"], ["INBOX"], 1000);
  assert.equal(echoes.consumeEcho("removed", "t1", ["INBOX"], 1500), true);
  assert.equal(echoes.isEcho("removed", "t1", ["INBOX"], 1500), false);
  assert.equal(echoes.isEcho("added", "t1", ["STARRED"], 1500), true);
});
