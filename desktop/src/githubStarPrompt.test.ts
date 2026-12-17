import assert from "node:assert/strict";
import test from "node:test";
import type { GitHubStarOffer } from "./desktopApi.ts";
import { dismissActionToast, getActionToasts, resetActionToasts } from "./actionToast.ts";
import {
  bumpSent,
  classifyOffer,
  previewSupportToast,
  readDismissed,
  recordSuccessfulSend,
  resetGitHubStarPromptForTests,
  SENDS_BEFORE_ASKING,
  waitForIdle,
  writeDismissed,
  type StarMemory,
} from "./githubStarPrompt.ts";

const links = { venmoUrl: "https://account.venmo.com/u/rdhagerty", githubUrl: "https://github.com/rhagerty32/z8l" };

function harness(offer: GitHubStarOffer, memory: StarMemory = { sent: null, dismissed: null }) {
  const shown: string[] = [];
  let idled = 0;
  const deps = {
    allow: () => true,
    readDismissed: () => readDismissed(memory),
    bumpSent: () => bumpSent(memory),
    writeDismissed: () => writeDismissed(memory),
    offer: async () => offer,
    waitForIdle: async () => {
      idled += 1;
    },
    showVenmo: () => shown.push("venmo"),
    showStar: () => shown.push("star"),
  };
  return { deps, shown, memory, idled: () => idled };
}

test("a missing gh asks for Baja Blast, and a star check decides the rest", () => {
  assert.equal(classifyOffer({ installed: false, starred: null, ...links }), "venmo");
  assert.equal(classifyOffer({ installed: false, starred: null, venmoUrl: "", githubUrl: links.githubUrl }), "later");
  assert.equal(classifyOffer({ installed: true, starred: true, ...links }), "dismiss");
  assert.equal(classifyOffer({ installed: true, starred: null, ...links }), "later");
  assert.equal(classifyOffer({ installed: true, starred: false, ...links }), "star");
});

test("the ask waits until the send after the fifth", async () => {
  resetGitHubStarPromptForTests();
  const box = harness({ installed: true, starred: false, ...links });
  for (let i = 0; i < SENDS_BEFORE_ASKING; i += 1) await recordSuccessfulSend(box.deps);
  assert.deepEqual(box.shown, []);
  assert.equal(box.idled(), 0);
  await recordSuccessfulSend(box.deps);
  assert.deepEqual(box.shown, ["star"]);
  assert.equal(box.idled(), 1);
  await recordSuccessfulSend(box.deps);
  assert.deepEqual(box.shown, ["star"]);
  assert.equal(box.memory.sent, String(SENDS_BEFORE_ASKING + 1));
});

test("no gh shows the Venmo ask and does not star", async () => {
  resetGitHubStarPromptForTests();
  const box = harness({ installed: false, starred: null, ...links }, { sent: String(SENDS_BEFORE_ASKING), dismissed: null });
  await recordSuccessfulSend(box.deps);
  assert.deepEqual(box.shown, ["venmo"]);
});

test("an account that already starred dismisses and does not ask", async () => {
  resetGitHubStarPromptForTests();
  const box = harness({ installed: true, starred: true, ...links }, { sent: String(SENDS_BEFORE_ASKING), dismissed: null });
  await recordSuccessfulSend(box.deps);
  assert.deepEqual(box.shown, []);
  assert.equal(box.idled(), 0);
  assert.equal(box.memory.dismissed, "true");
});

test("an unread star check does not ask and does not dismiss", async () => {
  resetGitHubStarPromptForTests();
  const box = harness({ installed: true, starred: null, ...links }, { sent: String(SENDS_BEFORE_ASKING), dismissed: null });
  await recordSuccessfulSend(box.deps);
  assert.deepEqual(box.shown, []);
  assert.equal(box.memory.dismissed, null);
});

test("a saved dismissal and a failed write never ask", async () => {
  resetGitHubStarPromptForTests();
  const saved = harness({ installed: true, starred: false, ...links }, { sent: "9", dismissed: "true" });
  await recordSuccessfulSend(saved.deps);
  assert.deepEqual(saved.shown, []);

  resetGitHubStarPromptForTests();
  const broken = harness(
    { installed: false, starred: null, ...links },
    { sent: null, dismissed: null, failWrite: true },
  );
  await recordSuccessfulSend(broken.deps);
  assert.deepEqual(broken.shown, []);
  assert.equal(readDismissed({ sent: null, dismissed: null, failRead: true }), null);
});

test("preview shows either toast without the send count or a saved dismissal", () => {
  resetGitHubStarPromptForTests();
  resetActionToasts();
  previewSupportToast("venmo");
  const venmo = getActionToasts().at(-1);
  assert.equal(venmo?.verb, "Enjoying z8l?");
  assert.equal(venmo?.action?.label, "Buy me a Baja Blast");
  dismissActionToast(venmo?.id ?? "");
  previewSupportToast("star");
  const star = getActionToasts().at(-1);
  assert.equal(star?.detail, "Give us a star on GitHub to let us know!");
  assert.equal(star?.action?.label, "Star on GitHub");
  dismissActionToast(star?.id ?? "");
  assert.equal(getActionToasts().length, 0);
});

test("idle restarts on input and waits until the window has focus", async () => {
  let timer: (() => void) | null = null;
  let focus = true;
  const listeners = new Set<() => void>();
  const pending = waitForIdle(
    {
      addEventListener: (_type, fn) => {
        listeners.add(fn);
      },
      removeEventListener: (_type, fn) => {
        listeners.delete(fn);
      },
      setTimeout: (fn) => {
        timer = fn;
        return 1;
      },
      clearTimeout: () => {
        timer = null;
      },
      hasFocus: () => focus,
      activeIsFrame: () => false,
    },
    30_000,
  );
  assert.equal(listeners.size, 1);
  focus = false;
  timer?.();
  focus = true;
  const restart = listeners.values().next().value as (() => void) | undefined;
  restart?.();
  timer?.();
  await pending;
  assert.equal(listeners.size, 0);
});
