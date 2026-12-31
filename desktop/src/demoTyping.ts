import type { Person } from "./types";

/**
 * DEMO ONLY — fake Dean typing + streaming ghost bubble prototype.
 *
 * This never touches the wire and never shows real draft text. It exists so
 * the typing/streaming UI can be judged in the real thread before any
 * streaming transport is built. Remove this file and its two call sites in
 * Thread.tsx to delete the demo entirely.
 *
 * Gating: dev builds and UI preview only (both compile-time flags, so a
 * release build folds this to off), and only in Ryan's Dean thread, the
 * `?bubbles=1` preview fixture, or when explicitly opted in with
 * `?demo=dean` / `localStorage["z8l.demoDeanTyping"] = "on"`. Opt out any
 * time with `?demo=off` or the same key set to `"off"`.
 */
export const DEMO_DEAN_THREAD_ID = "2b29054f-dc49-5582-a4b7-0d723a1fe957";
export const DEMO_PREVIEW_THREAD_ID = "pv-bubbles-dean";
export const DEMO_STORAGE_KEY = "z8l.demoDeanTyping";

/** Frame tick while the demo thread is open; paused when the window hides. */
export const DEMO_TICK_MS = 120;

export const DEMO_DEAN: Person = {
  name: "Dean Smith",
  email: "dean@spotparking.com",
  initials: "DS",
  color: "blue",
};

/** Fake text, written for the demo. Not a draft, never sent anywhere. */
export const DEMO_STREAM_TEXT =
  "Quick demo — this is fake text streaming in word by word, so you can see how a ghost bubble would feel before anything is sent.";

export function demoTypingEnabled(input: {
  dev: boolean;
  uiPreview: boolean;
  conversationID: string;
  search: string;
  stored: string | null;
}): boolean {
  if (!input.dev && !input.uiPreview) return false;
  const demo = (new URLSearchParams(input.search).get("demo") ?? "").trim().toLowerCase();
  if (demo === "off" || input.stored === "off") return false;
  if (demo === "dean" || demo === "on" || input.stored === "on") return true;
  return (
    input.conversationID === DEMO_DEAN_THREAD_ID ||
    input.conversationID === DEMO_PREVIEW_THREAD_ID
  );
}

export type DemoPhase = "dots" | "stream" | "hold" | "rest";

export type DemoFrame = {
  phase: DemoPhase;
  /** Words of DEMO_STREAM_TEXT visible in this frame. */
  words: number;
  text: string;
};

const DOTS_MS = 1_700;
const WORD_MS = 240;
const HOLD_MS = 4_200;
const REST_MS = 2_600;

export const DEMO_WORDS = DEMO_STREAM_TEXT.split(/\s+/);
export const DEMO_CYCLE_MS = DOTS_MS + DEMO_WORDS.length * WORD_MS + HOLD_MS + REST_MS;

/** Pure timeline: elapsed ms in the loop -> what the ghost bubble shows. */
export function demoFrameAt(elapsedMs: number, reducedMotion = false): DemoFrame {
  const t = ((elapsedMs % DEMO_CYCLE_MS) + DEMO_CYCLE_MS) % DEMO_CYCLE_MS;
  if (t < DOTS_MS) return { phase: "dots", words: 0, text: "" };
  const streamEnd = DOTS_MS + DEMO_WORDS.length * WORD_MS;
  if (t < streamEnd) {
    const words = reducedMotion
      ? DEMO_WORDS.length
      : Math.min(DEMO_WORDS.length, Math.floor((t - DOTS_MS) / WORD_MS) + 1);
    return { phase: "stream", words, text: DEMO_WORDS.slice(0, words).join(" ") };
  }
  if (t < streamEnd + HOLD_MS) {
    return { phase: "hold", words: DEMO_WORDS.length, text: DEMO_STREAM_TEXT };
  }
  return { phase: "rest", words: 0, text: "" };
}
