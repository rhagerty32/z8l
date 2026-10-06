/** Keyboard focus for messages in the open reading pane. */

export const MESSAGE_FOCUS = "[data-message-focus]";
export const OPEN_MESSAGE_MENU = "z8l-open-message-menu";
const TARGET_CLASS = "is-message-target";

const BLOCKING =
  "[data-z8l-menu], .person-popover, .attach-preview-overlay, .settings-overlay, .command-palette, .keyboard-help, .slack-send-root, .grok-bot-root";

/** Next index in a message list. Unfocused `N` starts at the top; unfocused `P` starts at the bottom. Ends clamp. */
export function stepMessageIndex(count: number, current: number, delta: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + delta));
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

/** Open the actions menu for the focused message, or the latest one in the thread. */
export function requestOpenMessageMenu(): boolean {
  if (document.querySelector("[data-z8l-menu]")) return false;
  const bubbles = visibleMessageBubbles();
  if (!bubbles.length) return false;
  const current = focusedMessageBubble();
  const target = current && bubbles.includes(current) ? current : bubbles[bubbles.length - 1];
  focusMessageBubble(target);
  target.dispatchEvent(new CustomEvent(OPEN_MESSAGE_MENU));
  return true;
}
