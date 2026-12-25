import assert from "node:assert/strict";
import test from "node:test";
import {
  relevantConversations,
  sameShownThreadState,
  threadPaneStateEqual,
  type ThreadPaneSnapshot,
} from "./threadPaneState.ts";

const open = { id: "open" };
const other = { id: "other" };
const forward = { id: "fwd", forwardParentID: "open" };

const ACCOUNT = { email: "me@example.com" };
const GOOGLE = { email: "me@example.com" };
const PEOPLE = { "a@example.com": { name: "A" } };
const LABELS: unknown[] = [];
const NO_SENDS: unknown[] = [];

function snapshot(patch: Partial<ThreadPaneSnapshot> = {}): ThreadPaneSnapshot {
  return {
    account: ACCOUNT,
    google: GOOGLE,
    people: PEOPLE,
    conversations: [open, other, forward],
    messages: { open: ["m1"], other: ["x"], fwd: ["f1"] },
    replyToEmailsByThread: { open: ["a@example.com"], other: ["b@example.com"] },
    replyCcByThread: {},
    replyBccByThread: {},
    draftAttachmentsByThread: {},
    pendingLabelsByThread: {},
    settingsOpen: false,
    gmailLabels: LABELS,
    undoSendIDs: NO_SENDS,
    ...patch,
  };
}

test("relevantConversations keeps the open thread and its forwards only", () => {
  assert.deepEqual(relevantConversations([other, open, forward], "open"), [open, forward]);
});

test("a sync delta in another thread does not re-render the open pane", () => {
  const prev = snapshot();
  const next = snapshot({
    conversations: [open, { id: "other", unread: true } as never, forward, { id: "new" }],
    messages: { open: prev.messages.open, other: ["x", "y"], fwd: prev.messages.fwd, new: ["n"] },
    replyToEmailsByThread: { open: prev.replyToEmailsByThread.open, other: ["c@example.com"] },
    draftAttachmentsByThread: { other: ["file"] },
  });
  assert.equal(threadPaneStateEqual(prev, next, "open"), true);
});

test("changes to the open thread, its forwards, or their messages re-render", () => {
  const prev = snapshot();
  assert.equal(
    threadPaneStateEqual(prev, snapshot({ conversations: [{ id: "open" }, other, forward] }), "open"),
    false,
    "open conversation object changed",
  );
  assert.equal(
    threadPaneStateEqual(
      prev,
      snapshot({ conversations: [open, other, forward, { id: "fwd2", forwardParentID: "open" }] }),
      "open",
    ),
    false,
    "a forward child appeared",
  );
  assert.equal(
    threadPaneStateEqual(
      prev,
      snapshot({ messages: { open: ["m1", "m2"], other: prev.messages.other, fwd: prev.messages.fwd } }),
      "open",
    ),
    false,
    "a message landed in the open thread",
  );
  assert.equal(
    threadPaneStateEqual(
      prev,
      snapshot({ messages: { open: prev.messages.open, other: prev.messages.other, fwd: ["f1", "f2"] } }),
      "open",
    ),
    false,
    "a message landed in a forward child",
  );
});

test("draft-map entries for the open thread and pending forwards re-render", () => {
  const prev = snapshot();
  assert.equal(
    threadPaneStateEqual(
      prev,
      snapshot({ replyToEmailsByThread: { open: ["z@example.com"], other: prev.replyToEmailsByThread.other } }),
      "open",
    ),
    false,
  );
  assert.equal(
    threadPaneStateEqual(
      prev,
      snapshot({ replyToEmailsByThread: { ...prev.replyToEmailsByThread, "forward:open:m1": ["z@example.com"] } }),
      "open",
    ),
    false,
    "addressing for a not-yet-sent forward",
  );
  assert.equal(
    threadPaneStateEqual(prev, snapshot({ pendingLabelsByThread: { fwd: ["label"] } }), "open"),
    false,
  );
  // Removing the open thread's entry is a change (addressing back to default).
  assert.equal(
    threadPaneStateEqual(prev, snapshot({ replyToEmailsByThread: { other: prev.replyToEmailsByThread.other } }), "open"),
    false,
  );
});

test("picked scalar keys still re-render, unpicked keys are not in the snapshot", () => {
  const prev = snapshot();
  assert.equal(threadPaneStateEqual(prev, snapshot({ undoSendIDs: ["send-1"] }), "open"), false);
  assert.equal(threadPaneStateEqual(prev, snapshot({ people: { "a@example.com": { name: "A2" } } }), "open"), false);
});

test("while Settings is open the pane stays frozen except account/google", () => {
  const prev = snapshot({ settingsOpen: true });
  const moved = snapshot({
    settingsOpen: true,
    account: prev.account,
    google: prev.google,
    conversations: [{ id: "open" }],
    messages: { open: ["changed"] },
  });
  assert.equal(threadPaneStateEqual(prev, moved, "open"), true);
  assert.equal(
    threadPaneStateEqual(prev, snapshot({ settingsOpen: true, account: prev.account, google: null }), "open"),
    false,
    "sign-out still applies",
  );
  assert.equal(
    threadPaneStateEqual(prev, snapshot({ settingsOpen: false, account: prev.account, google: prev.google }), "open"),
    false,
    "closing Settings re-renders with the live snapshot",
  );
});

test("sameShownThreadState keeps a stable object for identical narrowed collections", () => {
  const person = { name: "A" };
  const messages = ["m1"];
  const prev = { account: null, conversations: [open, forward], messages: { open: messages }, people: { a: person } };
  const rebuilt = { account: null, conversations: [open, forward], messages: { open: messages }, people: { a: person } };
  assert.equal(sameShownThreadState(prev, rebuilt), true);
  assert.equal(
    sameShownThreadState(prev, { ...rebuilt, people: { a: { name: "A" } } }),
    false,
    "a relevant person changed",
  );
  assert.equal(sameShownThreadState(prev, { ...rebuilt, account: { email: "x" } }), false);
});
