import {
  dismissActionToast,
  patchActionToast,
  pushActionToast,
} from "./actionToast.ts";
import { desktopAPI, type GitHubStarOffer } from "./desktopApi.ts";

export const SENT_KEY = "z8l.github-star-prompt:sent";
export const DISMISSED_KEY = "z8l.github-star-prompt:dismissed";
export const SENDS_BEFORE_ASKING = 5;
export const IDLE_MS = 30_000;

const ACTIVITY = ["pointerdown", "keydown", "wheel", "focus"] as const;

export type AskKind = "venmo" | "star" | "dismiss" | "later";

/** Missing `gh` asks for Baja Blast. A 204 dismisses. An unread status waits. */
export function classifyOffer(offer: GitHubStarOffer): AskKind {
  if (!offer.installed) return offer.venmoUrl ? "venmo" : "later";
  if (offer.starred === true) return "dismiss";
  if (offer.starred === null) return "later";
  return "star";
}

type IdleHost = {
  addEventListener(type: string, fn: () => void, options: { capture: true; passive: true }): void;
  removeEventListener(type: string, fn: () => void, capture: boolean): void;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
  hasFocus(): boolean;
  activeIsFrame(): boolean;
};

/** Resolves after `idleMs` with no input while this window has focus. */
export function waitForIdle(host: IdleHost, idleMs = IDLE_MS): Promise<void> {
  return new Promise((resolve) => {
    let timer = 0;
    const restart = () => {
      host.clearTimeout(timer);
      timer = host.setTimeout(() => {
        if (!host.hasFocus() || host.activeIsFrame()) return;
        for (const type of ACTIVITY) host.removeEventListener(type, restart, true);
        resolve();
      }, idleMs);
    };
    for (const type of ACTIVITY) {
      host.addEventListener(type, restart, { capture: true, passive: true });
    }
    restart();
  });
}

export type StarMemory = {
  sent: string | null;
  dismissed: string | null;
  failRead?: boolean;
  failWrite?: boolean;
};

export function readDismissed(memory: StarMemory): boolean | null {
  if (memory.failRead) return null;
  return memory.dismissed === "true";
}

export function bumpSent(memory: StarMemory): number | null {
  if (memory.failRead || memory.failWrite) return null;
  const current = memory.sent == null ? 0 : Number(memory.sent);
  if (!Number.isInteger(current) || current < 0) return null;
  const sent = current + 1;
  memory.sent = String(sent);
  return sent;
}

export function writeDismissed(memory: StarMemory): boolean {
  if (memory.failWrite) return false;
  memory.dismissed = "true";
  return true;
}

type PromptDeps = {
  allow(): boolean;
  readDismissed(): boolean | null;
  bumpSent(): number | null;
  writeDismissed(): boolean;
  offer(): Promise<GitHubStarOffer>;
  waitForIdle(): Promise<void>;
  showVenmo(offer: GitHubStarOffer): void;
  showStar(offer: GitHubStarOffer): void;
};

let shownThisSession = false;
let inFlight = false;
let dismissedThisSession = false;

export function resetGitHubStarPromptForTests(): void {
  shownThisSession = false;
  inFlight = false;
  dismissedThisSession = false;
}

function browserMemory(): StarMemory {
  const memory: StarMemory = { sent: null, dismissed: null };
  try {
    memory.sent = localStorage.getItem(SENT_KEY);
    memory.dismissed = localStorage.getItem(DISMISSED_KEY);
  } catch {
    memory.failRead = true;
  }
  return memory;
}

function persistMemory(memory: StarMemory): void {
  try {
    if (memory.sent != null) localStorage.setItem(SENT_KEY, memory.sent);
    if (memory.dismissed != null) localStorage.setItem(DISMISSED_KEY, memory.dismissed);
  } catch {
    memory.failWrite = true;
  }
}

function windowHost(): IdleHost {
  return {
    addEventListener: (type, fn, options) => window.addEventListener(type, fn, options),
    removeEventListener: (type, fn, capture) => window.removeEventListener(type, fn, capture),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id),
    hasFocus: () => document.hasFocus(),
    activeIsFrame: () => document.activeElement?.matches("iframe, webview") === true,
  };
}

function defaultDeps(): PromptDeps {
  const memory = browserMemory();
  return {
    allow: () => true,
    readDismissed: () => (dismissedThisSession ? true : readDismissed(memory)),
    bumpSent: () => {
      const sent = bumpSent(memory);
      if (sent != null) persistMemory(memory);
      if (memory.failWrite) return null;
      return sent;
    },
    writeDismissed: () => {
      const ok = writeDismissed(memory);
      if (ok) persistMemory(memory);
      return ok && !memory.failWrite;
    },
    offer: async () => {
      const api = desktopAPI();
      if (!api?.githubStarOffer) return { installed: true, starred: null, venmoUrl: "", githubUrl: "" };
      return api.githubStarOffer();
    },
    waitForIdle: () => waitForIdle(windowHost()),
    showVenmo,
    showStar,
  };
}

function rememberDismissed(deps: PromptDeps): void {
  dismissedThisSession = true;
  deps.writeDismissed();
}

/** One burst from the toast. The library loads only after a real star. */
export async function celebrateToast(toastId: string): Promise<void> {
  if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const el = document.querySelector<HTMLElement>(`[data-toast-id="${toastId}"]`);
  const rect = el?.getBoundingClientRect();
  const origin =
    rect && rect.width > 0
      ? { x: (rect.left + rect.width / 2) / window.innerWidth, y: (rect.top + rect.height / 2) / window.innerHeight }
      : { x: 0.5, y: 0.85 };
  const { default: confetti } = await import("canvas-confetti");
  // The default call paints in a worker. Electron leaves that canvas blank.
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.position = "fixed";
  canvas.style.inset = "0";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.pointerEvents = "none";
  canvas.style.zIndex = "10000";
  document.body.appendChild(canvas);
  const fire = confetti.create(canvas, { resize: true, useWorker: false });
  try {
    await fire({
      particleCount: 160,
      spread: 360,
      startVelocity: 38,
      gravity: 1.6,
      ticks: 140,
      origin,
      disableForReducedMotion: true,
    });
  } finally {
    canvas.remove();
  }
}

function rememberAsk(): void {
  dismissedThisSession = true;
  try {
    localStorage.setItem(DISMISSED_KEY, "true");
  } catch {
    /* a failed write still ends the ask for this session */
  }
}

function showVenmo(offer: GitHubStarOffer, persist = true): void {
  let id = "";
  const open = () => {
    void desktopAPI()
      ?.openSupportLink?.(offer.venmoUrl)
      ?.then((opened) => {
        if (opened) dismissActionToast(id);
      });
  };
  id = pushActionToast({
    verb: "Enjoying z8l?",
    undoable: false,
    hold: true,
    action: { label: "Buy me a Baja Blast", keep: true, paint: "baja", run: open },
    secondary: { label: "Dismiss", run: () => dismissActionToast(id) },
    onClose: () => {
      if (persist) rememberAsk();
    },
  }).id;
}

function showStar(offer: GitHubStarOffer, persist = true): void {
  let id = "";
  let closed = false;
  const openGitHub = () => {
    void desktopAPI()
      ?.openSupportLink?.(offer.githubUrl)
      ?.then((opened) => {
        if (closed) return;
        if (opened) {
          dismissActionToast(id);
          return;
        }
        patchActionToast(id, {
          action: { label: "Open GitHub", keep: true, paint: "star", run: openGitHub },
        });
      });
  };
  const starInPlace = () => {
    patchActionToast(id, {
      action: { label: "Starring…", keep: true, paint: "star", disabled: true, run: () => undefined },
    });
    const star = desktopAPI()?.githubStar;
    if (!star) {
      openGitHub();
      return;
    }
    void star()
      .then((starred) => {
        if (closed) return;
        if (starred) {
          if (persist) rememberAsk();
          patchActionToast(id, {
            verb: "Thanks for the star!",
            detail: "It really helps z8l grow.",
            hold: false,
            ttlMs: 5_000,
            clearActions: true,
          });
          void celebrateToast(id);
          return;
        }
        openGitHub();
      })
      .catch(() => {
        if (!closed) openGitHub();
      });
  };
  id = pushActionToast({
    verb: "Enjoying z8l?",
    detail: "Give us a star on GitHub to let us know!",
    undoable: false,
    hold: true,
    lead: "star",
    action: { label: "Star on GitHub", keep: true, paint: "star", run: starInPlace },
    secondary: { label: "Dismiss", run: () => dismissActionToast(id) },
    onClose: () => {
      closed = true;
      if (persist) rememberAsk();
    },
  }).id;
}

const PREVIEW_OFFER: GitHubStarOffer = {
  installed: true,
  starred: false,
  venmoUrl: "https://account.venmo.com/u/rdhagerty",
  githubUrl: "https://github.com/rhagerty32/z8l",
};

/** Shows one ask immediately. Closing it does not count as the real dismissal. */
export function previewSupportToast(kind: "star" | "venmo"): void {
  if (kind === "venmo") showVenmo(PREVIEW_OFFER, false);
  else showStar(PREVIEW_OFFER, false);
}

/**
 * Counts a send Gmail accepted. After more than five, asks once per session when the user is idle.
 * Never asks after a dismissal, or when storage cannot be read or written.
 */
export async function recordSuccessfulSend(overrides: Partial<PromptDeps> = {}): Promise<void> {
  const deps = { ...defaultDeps(), ...overrides };
  if (!deps.allow()) return;
  if (shownThisSession || inFlight) return;
  const dismissed = deps.readDismissed();
  if (dismissed === null || dismissed) return;
  const sent = deps.bumpSent();
  if (sent === null || sent <= SENDS_BEFORE_ASKING) return;
  inFlight = true;
  try {
    const blocked = () => {
      const value = deps.readDismissed();
      return value === null || value;
    };
    if (blocked()) return;
    const offer = await deps.offer();
    if (blocked()) return;
    const kind = classifyOffer(offer);
    if (kind === "later") return;
    if (kind === "dismiss") {
      rememberDismissed(deps);
      return;
    }
    await deps.waitForIdle();
    if (blocked()) return;
    shownThisSession = true;
    if (kind === "venmo") deps.showVenmo(offer);
    else deps.showStar(offer);
  } catch {
    /* a failed check can run again on a later send */
  } finally {
    inFlight = false;
  }
}
