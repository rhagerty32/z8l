import assert from "node:assert/strict";
import test from "node:test";
import {
  isOtpAutoArchiveEligible,
  OTP_AUTO_ARCHIVE_DELAY_MS,
  OTP_AUTO_ARCHIVE_RECHECK_MS,
  OtpAutoArchiveScheduler,
  type OtpArchiveCandidate,
  type OtpArchiveMessage,
} from "./otpAutoArchive.ts";

const NOW = "2026-12-20T12:00:00.000Z";

function candidate(patch: Partial<OtpArchiveCandidate> = {}): OtpArchiveCandidate {
  return {
    id: "t1",
    mailbox: "inbox",
    subject: "Your verification code",
    preview: "Your verification code is 482193. It expires in 10 minutes.",
    lastMessageAt: NOW,
    unread: true,
    pinnedAt: null,
    ...patch,
  };
}

/** Manual timers: `tick(ms)` fires everything due, in schedule order. */
function harness(options: { enabled?: boolean; interacting?: boolean } = {}) {
  const state = {
    enabled: options.enabled ?? true,
    interacting: options.interacting ?? false,
    conversations: [candidate()],
    messages: {} as Record<string, OtpArchiveMessage[] | undefined>,
    archived: [] as string[],
    savedHandled: [] as string[],
  };
  let clock = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const scheduler = new OtpAutoArchiveScheduler({
    isEnabled: () => state.enabled,
    isInteracting: () => state.interacting,
    current: (id) => {
      const conversation = state.conversations.find((item) => item.id === id);
      return conversation ? { conversation, messages: state.messages[id] } : undefined;
    },
    archive: (id) => {
      state.archived.push(id);
      state.conversations = state.conversations.map((item) =>
        item.id === id ? { ...item, mailbox: "archive" as const } : item,
      );
    },
    loadHandled: () => state.savedHandled,
    saveHandled: (keys) => {
      state.savedHandled = keys;
    },
    now: () => Date.parse(NOW) + clock,
    setTimer: (fn, ms) => {
      const handle = ++seq;
      timers.set(handle, { at: clock + ms, fn });
      return handle;
    },
    clearTimer: (handle) => {
      timers.delete(handle as number);
    },
  });
  const tick = (ms: number) => {
    clock += ms;
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= clock)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) return;
      timers.delete(due[0]);
      due[1].fn();
    }
  };
  const observe = () => scheduler.observe(state.conversations, state.messages);
  return { state, scheduler, tick, observe };
}

test("eligibility follows the list row: inbox code mail only", () => {
  assert.equal(isOtpAutoArchiveEligible(candidate()), true);
  assert.equal(isOtpAutoArchiveEligible(candidate({ mailbox: "archive" })), false);
  assert.equal(isOtpAutoArchiveEligible(candidate({ mailbox: "spam" })), false);
  assert.equal(isOtpAutoArchiveEligible(candidate({ pinnedAt: NOW })), false);
  assert.equal(isOtpAutoArchiveEligible(candidate({ hasDraft: true })), false);
  assert.equal(isOtpAutoArchiveEligible(candidate({ forwardParentID: "parent" })), false);
  assert.equal(isOtpAutoArchiveEligible(candidate({ esign: { signed: 0 } })), false);
  assert.equal(
    isOtpAutoArchiveEligible(candidate({ subject: "Lunch tomorrow", preview: "See you at 123456 Main St" })),
    false,
  );
});

test("eligibility reads the loaded body over the preview", () => {
  const bare = candidate({ subject: "Sign in", preview: "" });
  assert.equal(isOtpAutoArchiveEligible(bare), false);
  assert.equal(
    isOtpAutoArchiveEligible(bare, [{ body: "Your one-time code is 902104", fromSelf: false }]),
    true,
  );
  // Preview said code, loaded body says otherwise: the body wins.
  assert.equal(
    isOtpAutoArchiveEligible(candidate(), [
      { body: "Your verification code expired. Request a new one from the app.", fromSelf: false },
    ]),
    false,
  );
  // Own mail never counts, even when it quotes a code.
  assert.equal(
    isOtpAutoArchiveEligible(bare, [{ body: "my code was 902104", fromSelf: true }]),
    false,
  );
});

test("a code thread archives one delay after it is first seen", () => {
  const { state, tick, observe } = harness();
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS - 1);
  assert.deepEqual(state.archived, []);
  tick(1);
  assert.deepEqual(state.archived, ["t1"]);
  assert.equal(state.savedHandled.length, 1);
});

test("repeated scans do not stack timers or archive twice", () => {
  const { state, tick, observe } = harness();
  observe();
  observe();
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  assert.deepEqual(state.archived, ["t1"]);
});

test("an open thread is rechecked, not archived under the reader", () => {
  const { state, tick, observe } = harness({ interacting: true });
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  assert.deepEqual(state.archived, []);
  tick(OTP_AUTO_ARCHIVE_RECHECK_MS * 3);
  assert.deepEqual(state.archived, []);
  state.interacting = false;
  tick(OTP_AUTO_ARCHIVE_RECHECK_MS);
  assert.deepEqual(state.archived, ["t1"]);
});

test("turning the setting off cancels pending archives", () => {
  const { state, tick, observe } = harness();
  observe();
  state.enabled = false;
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS * 2);
  assert.deepEqual(state.archived, []);
  // Back on: the thread is still there, so it arms again.
  state.enabled = true;
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  assert.deepEqual(state.archived, ["t1"]);
});

test("archiving by hand first means restoring later does not re-archive", () => {
  const { state, tick, observe } = harness();
  observe();
  state.conversations = [candidate({ mailbox: "archive" })];
  observe();
  state.conversations = [candidate()];
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS * 2);
  assert.deepEqual(state.archived, []);
});

test("pinning during the window calls the archive off", () => {
  const { state, tick, observe } = harness();
  observe();
  state.conversations = [candidate({ pinnedAt: NOW })];
  tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  assert.deepEqual(state.archived, []);
  // Unpinning does not revive it; the reader said keep.
  state.conversations = [candidate()];
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  assert.deepEqual(state.archived, []);
});

test("a fresh code in the same thread re-arms after the first archive", () => {
  const { state, tick, observe } = harness();
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  assert.deepEqual(state.archived, ["t1"]);
  state.conversations = [
    candidate({
      lastMessageAt: "2026-12-20T13:00:00.000Z",
      preview: "Your verification code is 771204.",
    }),
  ];
  tick(60 * 60_000); // an hour passes; the fresh code's timestamp is now real
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  assert.deepEqual(state.archived, ["t1", "t1"]);
});

test("handled keys survive a restart, and unhandled inbox code mail re-derives", () => {
  const first = harness();
  first.observe();
  first.tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  assert.deepEqual(first.state.archived, ["t1"]);

  // Relaunch with the thread restored to the inbox by hand: no re-archive.
  const restored = harness();
  restored.state.savedHandled = first.state.savedHandled;
  restored.observe();
  restored.tick(OTP_AUTO_ARCHIVE_DELAY_MS * 2);
  assert.deepEqual(restored.state.archived, []);

  // Relaunch before the timer ever fired: still archives, one delay after launch.
  const relaunched = harness();
  relaunched.observe();
  relaunched.tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  assert.deepEqual(relaunched.state.archived, ["t1"]);
});

test("non-code inbox mail is left alone", () => {
  const { state, tick, observe } = harness();
  state.conversations = [
    candidate({ id: "a", subject: "Invoice 482193", preview: "Amount due Friday" }),
    candidate({ id: "b", subject: "Sale ends today", preview: "Use discount code SAVE20 at checkout" }),
  ];
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS * 2);
  assert.deepEqual(state.archived, []);
});

test("old code mail is not swept on launch", () => {
  const { state, tick, observe } = harness();
  state.conversations = [candidate({ lastMessageAt: "2026-12-18T12:00:00.000Z" })];
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS * 4);
  assert.deepEqual(state.archived, []);
});

test("already-read code mail never arms", () => {
  const { state, tick, observe } = harness();
  state.conversations = [candidate({ unread: false })];
  observe();
  tick(OTP_AUTO_ARCHIVE_DELAY_MS * 4);
  assert.deepEqual(state.archived, []);
});

test("reading during the delay still archives once the reader moves on", () => {
  const { state, tick, observe } = harness();
  observe();
  state.conversations = [candidate({ unread: false })];
  tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  assert.deepEqual(state.archived, ["t1"]);
});

test("door, confirmation, and pickup codes are not eligible", () => {
  for (const preview of [
    "Your door code is 4821.",
    "Hotel confirmation code 123456.",
    "Your pickup code is 771204.",
    "Access code 482193 for the building.",
  ]) {
    assert.equal(isOtpAutoArchiveEligible(candidate({ subject: "Details", preview })), false, preview);
  }
});

test("an alphanumeric token is copyable but not auto-archived", () => {
  assert.equal(
    isOtpAutoArchiveEligible(
      candidate({ subject: "Sign in", preview: "Your one-time password is AB12CD." }),
    ),
    false,
  );
});

test("starred, important, and future-dated code mail never arms", () => {
  assert.equal(isOtpAutoArchiveEligible(candidate({ starred: true })), false);
  assert.equal(isOtpAutoArchiveEligible(candidate({ important: true })), false);
  const h = harness();
  h.state.conversations = [candidate({ lastMessageAt: "2026-12-20T13:00:00.000Z" })]; // 1h future
  h.scheduler.observe(h.state.conversations, {});
  h.tick(OTP_AUTO_ARCHIVE_DELAY_MS + OTP_AUTO_ARCHIVE_RECHECK_MS);
  assert.deepEqual(h.state.archived, []);
});

test("a human reply after the code does not archive", () => {
  const h = harness();
  h.state.messages = {
    t1: [
      { body: "Your verification code is 482193" },
      { body: "Thanks, that worked — see you at lunch" },
    ],
  };
  h.scheduler.observe(h.state.conversations, h.state.messages);
  h.tick(OTP_AUTO_ARCHIVE_DELAY_MS);
  assert.deepEqual(h.state.archived, []);
});
