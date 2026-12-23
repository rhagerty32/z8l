/** Keyboard focus for messages in the open reading pane. */

export const MESSAGE_FOCUS = "[data-message-focus]";
export const OPEN_MESSAGE_MENU = "z8l-open-message-menu";
export const MESSAGE_ACTION = "z8l-message-action";

export type MessageAction = "copy" | "copy-link" | "quote" | "raw-headers" | "raw-plain" | "raw-mime" | "raw-html" | "delete" | "unsend" | "cancel-send";
export const REPLY_FOCUSED = "z8l-reply-focused";
export const FORWARD_FOCUSED = "z8l-forward-focused";
export const TOGGLE_MESSAGE = "z8l-toggle-message";
export const FRAME_FOCUS = "z8l-frame-focus";
const TARGET_CLASS = "is-message-target";
const QUOTE_TOGGLE = "[data-z8l-quote-toggle]";
const BRANCH_TOGGLE = "[data-branch-toggle]:not(:disabled)";
const DIGEST_TOGGLE = "[data-digest-toggle]";
const ATTACH_OPENER = "[data-attach-opener]";

const BLOCKING =
  "[data-z8l-menu], .person-popover, .attach-preview-overlay, .settings-overlay, .command-palette, .keyboard-help, .slack-send-root, .grok-bot-root";

/** Next index in a message list. Unfocused `N` starts at the top; unfocused `P` starts at the bottom. Ends clamp. */
export function stepMessageIndex(count: number, current: number, delta: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + delta));
}

/** True when a link or control inside a sandboxed mail frame has focus. The frame's document is a separate tree, so the parent bubble does not match :focus-within. Nodes in that document fail the parent's `instanceof Element`. */
export function frameDocumentHasFocus(doc: Document | null | undefined): boolean {
  const active = doc?.activeElement;
  if (!doc || !active || active.nodeType !== 1) return false;
  return active !== doc.body && active !== doc.documentElement;
}

/** Tell the message bubble that focus entered or left its rendered HTML frame. */
export function publishFrameFocus(frame: HTMLElement, focused: boolean): void {
  frame.closest(MESSAGE_FOCUS)?.dispatchEvent(new CustomEvent(FRAME_FOCUS, { detail: focused }));
}

export function activeThreadPane(root: ParentNode = document): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>(".thread-pane:not(.is-inactive)") ??
    root.querySelector<HTMLElement>(".thread-pane")
  );
}

export function visibleMessageBubbles(root: ParentNode = document): HTMLElement[] {
  const pane = activeThreadPane(root);
  if (!pane) return [];
  return Array.from(pane.querySelectorAll<HTMLElement>(MESSAGE_FOCUS)).filter((el) => {
    if (el.closest("[hidden]")) return false;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return el.getClientRects().length > 0;
  });
}

export function focusedMessageBubble(): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  return active.closest<HTMLElement>(MESSAGE_FOCUS);
}

/** Overlays own the keyboard. Bare N/P should not move a message underneath them. */
export function messageNavBlocked(): boolean {
  return Boolean(document.querySelector(BLOCKING));
}

export function messageMenuPoint(bubble: HTMLElement): { x: number; y: number } {
  const rect = bubble.getBoundingClientRect();
  return { x: Math.round(rect.left), y: Math.round(rect.bottom + 6) };
}

export function focusMessageBubble(el: HTMLElement) {
  document.querySelectorAll(`.${TARGET_CLASS}`).forEach((node) => node.classList.remove(TARGET_CLASS));
  el.classList.add(TARGET_CLASS);
  el.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** Move keyboard focus between visible messages in the active thread. */
export function focusMessageByDelta(delta: 1 | -1, root: ParentNode = document): boolean {
  const bubbles = visibleMessageBubbles(root);
  if (!bubbles.length) return false;
  const currentBubble = focusedMessageBubble();
  const current = currentBubble ? bubbles.indexOf(currentBubble) : -1;
  const target = bubbles[stepMessageIndex(bubbles.length, current, delta)];
  if (!target) return false;
  focusMessageBubble(target);
  return true;
}

/** Prefer the focused row. Otherwise the newest one. */
export function messageActionTarget(bubbles: HTMLElement[], current: HTMLElement | null): HTMLElement | null {
  if (bubbles.length === 0) return null;
  if (current && bubbles.includes(current)) return current;
  return bubbles[bubbles.length - 1] ?? null;
}

export type CollapseDirection = "expand" | "collapse" | "none";

/** Expand when anything is still closed. Collapse only when every control is open. */
export function collapseAllDirection(expanded: boolean[]): CollapseDirection {
  if (expanded.length === 0) return "none";
  return expanded.some((open) => !open) ? "expand" : "collapse";
}

export function readingPaneOwnsKey(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(".composer-wrap, .name-rename, [data-z8l-menu], [data-z8l-snooze], .attach-preview-overlay, .person-popover")) {
    return false;
  }
  return Boolean(target.closest(".thread-pane"));
}

function messageBubbles(root: ParentNode = document): HTMLElement[] {
  return visibleMessageBubbles(root).filter((el) => el.classList.contains("bubble"));
}

/** Focused message bubble, or the newest visible one. A collapsed group uses its newest visible message. */
export function focusedOrLatestMessage(root: ParentNode = document): HTMLElement | null {
  const bubbles = messageBubbles(root);
  const current = focusedMessageBubble();
  if (current?.classList.contains("bubble") && bubbles.includes(current)) return current;
  if (current) {
    const group = current.closest(".sender-digest, .branch-run");
    if (group) {
      const inside = bubbles.filter((bubble) => group.contains(bubble));
      if (inside.length) return inside[inside.length - 1] ?? null;
    }
  }
  return bubbles[bubbles.length - 1] ?? null;
}

function clickControl(el: HTMLElement | null | undefined): boolean {
  if (!el) return false;
  el.click();
  return true;
}

function isExpandedControl(el: HTMLElement): boolean {
  if (el.hasAttribute("data-message-expand")) return el.getAttribute("data-message-expand") === "open";
  return el.getAttribute("aria-expanded") === "true";
}

function setExpandedControl(el: HTMLElement, open: boolean) {
  if (isExpandedControl(el) === open) return;
  if (el.hasAttribute("data-message-expand")) {
    el.dispatchEvent(new CustomEvent(TOGGLE_MESSAGE));
    return;
  }
  el.click();
}

/** Expand or collapse the focused message, its quote, or the collapsed group that holds focus. */
export function toggleFocusedMessage(root: ParentNode = document): boolean {
  const stops = visibleMessageBubbles(root);
  const current = focusedMessageBubble();
  const target = messageActionTarget(stops, current && stops.includes(current) ? current : null);
  if (!target) return false;

  if (target.matches("[data-digest-toggle], [data-branch-toggle]")) {
    if (target.getAttribute("aria-expanded") == null) return false;
    if (document.activeElement !== target) focusMessageBubble(target);
    target.click();
    return true;
  }

  const quote = target.querySelector<HTMLElement>(QUOTE_TOGGLE);
  if (target.hasAttribute("data-message-expand") || quote) {
    if (document.activeElement !== target) focusMessageBubble(target);
    target.dispatchEvent(new CustomEvent(TOGGLE_MESSAGE));
    return true;
  }
  const branch = target.closest(".branch-run")?.querySelector<HTMLElement>(BRANCH_TOGGLE) ?? null;
  if (clickControl(branch)) return true;
  const digest = target.closest(".sender-digest")?.querySelector<HTMLElement>(DIGEST_TOGGLE) ?? null;
  if (digest) {
    digest.click();
    if (digest.isConnected) focusMessageBubble(digest);
    return true;
  }
  return false;
}

function collapsibleIn(pane: ParentNode) {
  return {
    messages: [...pane.querySelectorAll<HTMLElement>("[data-message-expand]")],
    quotes: [...pane.querySelectorAll<HTMLElement>(QUOTE_TOGGLE)],
    branches: [...pane.querySelectorAll<HTMLElement>(BRANCH_TOGGLE)],
    digests: [...pane.querySelectorAll<HTMLElement>(DIGEST_TOGGLE)],
  };
}

/** Expand every closed message, quote, and group, or collapse them when they are all open. */
export function toggleAllMessages(root: ParentNode = document): boolean {
  const pane = activeThreadPane(root);
  if (!pane) return false;
  const first = collapsibleIn(pane);
  const all = [...first.messages, ...first.quotes, ...first.branches, ...first.digests];
  if (!all.length) return false;
  const direction = collapseAllDirection(all.map(isExpandedControl));
  if (direction === "none") return false;
  const open = direction === "expand";
  const active = document.activeElement;
  const apply = (groups: HTMLElement[][]) => {
    for (const group of groups) {
      for (const el of group) setExpandedControl(el, open);
    }
  };
  if (open) {
    apply([first.messages, first.branches, first.digests, first.quotes]);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        for (const el of collapsibleIn(pane).quotes) setExpandedControl(el, true);
      });
    }
  } else {
    apply([first.quotes, first.messages, first.branches, first.digests]);
  }
  if (active instanceof HTMLElement && active.isConnected) active.focus({ preventScroll: true });
  return true;
}

export function focusLatestMessage(root: ParentNode = document): boolean {
  const target = messageBubbles(root).at(-1);
  if (!target) return false;
  focusMessageBubble(target);
  return true;
}

export function openFocusedAttachment(root: ParentNode = document): boolean {
  const target = focusedOrLatestMessage(root);
  if (!target) return false;
  const opener = target.querySelector<HTMLElement>(ATTACH_OPENER);
  if (!opener) return false;
  focusMessageBubble(target);
  opener.click();
  return true;
}

function markMessageTarget(el: HTMLElement) {
  document.querySelectorAll(`.${TARGET_CLASS}`).forEach((node) => node.classList.remove(TARGET_CLASS));
  el.classList.add(TARGET_CLASS);
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
}

export function replyToFocusedMessage(mode: "reply" | "replyAll", root: ParentNode = document): boolean {
  const target = focusedOrLatestMessage(root);
  if (!target) return false;
  // Keep focus on the list row or message that started the reply. The composer
  // records that element and Escape returns there.
  markMessageTarget(target);
  target.dispatchEvent(new CustomEvent(REPLY_FOCUSED, { detail: { mode } }));
  return true;
}

export function forwardFocusedMessage(root: ParentNode = document): boolean {
  const target = focusedOrLatestMessage(root);
  if (!target) return false;
  markMessageTarget(target);
  target.dispatchEvent(new CustomEvent(FORWARD_FOCUSED));
  return true;
}

/** Run a message-menu action on the focused bubble, or the newest visible one. */
export function dispatchMessageAction(action: MessageAction, root: ParentNode = document): boolean {
  const bubbles = messageBubbles(root);
  const target = messageActionTarget(bubbles, focusedMessageBubble());
  if (!target) return false;
  target.dispatchEvent(new CustomEvent(MESSAGE_ACTION, { detail: action }));
  return true;
}

/** Open the actions menu for the focused message, or the latest one in the thread. */
export function requestOpenMessageMenu(): boolean {
  if (document.querySelector("[data-z8l-menu]")) return false;
  const bubbles = messageBubbles();
  const target = messageActionTarget(bubbles, focusedMessageBubble());
  if (!target) return false;
  focusMessageBubble(target);
  target.dispatchEvent(new CustomEvent(OPEN_MESSAGE_MENU));
  return true;
}
