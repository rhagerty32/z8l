/**
 * Pages the user opened: lists, threads, settings sections, and Spaces.
 * Back returns to the previous page. A new page drops the forward list.
 */

import type { InboxTab, Mailbox, Nav, Z8lBucket } from "./types";

export type ViewPlace = { key: string };

export type ViewStack = { back: ViewPlace[]; forward: ViewPlace[]; current: ViewPlace | null };

const LIMIT = 50;

const TABS = new Set<string>(["primary", "social", "promotions", "updates", "forums"]);
const BUCKETS = new Set<string>(["imbox", "feed", "paperTrail"]);
const MAILBOXES = new Set<string>(["inbox", "sent", "drafts", "trash", "spam", "archive"]);

export function emptyViewStack(): ViewStack {
  return { back: [], forward: [], current: null };
}

export function navKey(nav: Nav): string {
  switch (nav.kind) {
    case "tab":
      return `tab:${nav.tab}`;
    case "z8l":
      return `z8l:${nav.bucket}`;
    case "mailbox":
      return `mailbox:${nav.mailbox}`;
    case "label":
      return `label:${nav.id}`;
    default:
      return nav.kind;
  }
}

export function navFromKey(key: string): Nav | null {
  const colon = key.indexOf(":");
  if (colon < 0) {
    if (key === "unread" || key === "waiting" || key === "todo" || key === "snoozed" || key === "scheduled" || key === "all") {
      return { kind: key };
    }
    return null;
  }
  const kind = key.slice(0, colon);
  const rest = key.slice(colon + 1);
  if (kind === "tab" && TABS.has(rest)) return { kind: "tab", tab: rest as InboxTab };
  if (kind === "z8l" && BUCKETS.has(rest)) return { kind: "z8l", bucket: rest as Z8lBucket };
  if (kind === "mailbox" && MAILBOXES.has(rest)) return { kind: "mailbox", mailbox: rest as Mailbox };
  if (kind === "label" && rest) return { kind: "label", id: rest };
  return null;
}

export function listPlace(nav: string): ViewPlace {
  return { key: `list\t${nav}` };
}

export function threadPlace(nav: string, id: string): ViewPlace {
  return { key: `thread\t${nav}\t${id}` };
}

export function settingsPlace(section: string, subpage?: string | null): ViewPlace {
  return { key: subpage ? `settings\t${section}\t${subpage}` : `settings\t${section}` };
}

export function spacesPlace(spaceId: string, page: string): ViewPlace {
  return { key: `spaces\t${spaceId}\t${page}` };
}

/** Record `place`. The same page does not grow the stack. Moving back to the previous page pops it. */
export function notePlace(stack: ViewStack, place: ViewPlace): ViewStack {
  if (!stack.current) return { ...stack, current: place };
  if (stack.current.key === place.key) return stack;
  const previous = stack.back[stack.back.length - 1];
  if (previous?.key === place.key) {
    return {
      back: stack.back.slice(0, -1),
      forward: [...stack.forward, stack.current],
      current: place,
    };
  }
  const back = [...stack.back, stack.current];
  if (back.length > LIMIT) back.splice(0, back.length - LIMIT);
  return { back, forward: [], current: place };
}

export function stepPlaceBack(stack: ViewStack): { stack: ViewStack; place: ViewPlace } | null {
  if (!stack.current || stack.back.length === 0) return null;
  const place = stack.back[stack.back.length - 1]!;
  return {
    place,
    stack: {
      back: stack.back.slice(0, -1),
      forward: [...stack.forward, stack.current],
      current: place,
    },
  };
}

export function stepPlaceForward(stack: ViewStack): { stack: ViewStack; place: ViewPlace } | null {
  if (!stack.current || stack.forward.length === 0) return null;
  const place = stack.forward[stack.forward.length - 1]!;
  return {
    place,
    stack: {
      back: [...stack.back, stack.current],
      forward: stack.forward.slice(0, -1),
      current: place,
    },
  };
}

let stack = emptyViewStack();
let applying = false;
let openedThreadId: string | null = null;
let lastGesture = 0;
let lastDirection: "back" | "forward" | null = null;

export function isApplyingView(): boolean {
  return applying;
}

/** The thread the user opened. A list preview does not count. */
export function noteOpenedThread(id: string | null): void {
  if (applying) return;
  openedThreadId = id;
}

export function forceOpenedThread(id: string | null): void {
  openedThreadId = id;
}

export function getOpenedThread(): string | null {
  return openedThreadId;
}

export function noteView(place: ViewPlace): void {
  if (applying) {
    stack = { ...stack, current: place };
    return;
  }
  stack = notePlace(stack, place);
}

export function travelViewPlace(direction: "back" | "forward"): ViewPlace | null {
  const stepped = direction === "back" ? stepPlaceBack(stack) : stepPlaceForward(stack);
  if (!stepped) return null;
  stack = stepped.stack;
  applying = true;
  return stepped.place;
}

export function finishTravel(): void {
  applying = false;
}

export function resetViewHistoryForTests(): void {
  stack = emptyViewStack();
  applying = false;
  openedThreadId = null;
  lastGesture = 0;
  lastDirection = null;
}

/** One side-button press emits several swipe events. The first one steps. */
export function beginHistoryGesture(direction: "back" | "forward"): boolean {
  const now = Date.now();
  if (direction === lastDirection && now - lastGesture < 700) return false;
  lastGesture = now;
  lastDirection = direction;
  return true;
}

/** Capture the mouse back and forward buttons before the window treats them as browser history. */
export function installThreadTrail(onGesture: (direction: "back" | "forward") => void): () => void {
  const down = (event: MouseEvent) => {
    if (event.button !== 3 && event.button !== 4) return;
    event.preventDefault();
  };
  const up = (event: MouseEvent) => {
    if (event.button !== 3 && event.button !== 4) return;
    event.preventDefault();
    onGesture(event.button === 3 ? "back" : "forward");
  };
  window.addEventListener("mousedown", down, true);
  window.addEventListener("mouseup", up, true);
  window.addEventListener("auxclick", up, true);
  return () => {
    window.removeEventListener("mousedown", down, true);
    window.removeEventListener("mouseup", up, true);
    window.removeEventListener("auxclick", up, true);
  };
}
