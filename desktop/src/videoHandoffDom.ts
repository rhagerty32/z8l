import { MOTION, type Rect } from "./inlineImages";
import { animateOnce } from "./inlineMotion";
import { rectFromBox, rectsNear, videoMorphKeyframes } from "./videoHandoff";

const PIN_PROPS = [
  "position",
  "left",
  "top",
  "width",
  "height",
  "z-index",
  "margin",
  "max-height",
  "max-width",
  "min-width",
  "aspect-ratio",
  "overflow",
  "border-radius",
] as const;

const CARD_RADIUS = "12px";

export function prefersReducedVideoMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function rectOfVideo(el: Element): Rect {
  return rectFromBox(el.getBoundingClientRect());
}

/** Wait until the preview overlay padding and card box stop moving. */
export async function waitForOverlayLayout(card: HTMLElement): Promise<void> {
  const overlay = card.closest(".attach-preview-overlay");
  let last = "";
  let stable = 0;
  for (let i = 0; i < 24; i++) {
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
    const box = card.getBoundingClientRect();
    const pad =
      overlay instanceof HTMLElement
        ? `${getComputedStyle(overlay).paddingTop}|${getComputedStyle(overlay).paddingBottom}`
        : "";
    const key = `${pad}|${box.top.toFixed(1)}|${box.height.toFixed(1)}|${box.width.toFixed(1)}`;
    if (key === last) stable += 1;
    else stable = 0;
    last = key;
    if (stable >= 2) return;
  }
}

export function pinVideoRect(el: HTMLElement, rect: Rect) {
  el.classList.add("is-morphing");
  el.style.position = "fixed";
  el.style.left = `${rect.left}px`;
  el.style.top = `${rect.top}px`;
  el.style.width = `${rect.width}px`;
  el.style.height = `${rect.height}px`;
  el.style.zIndex = "130";
  el.style.margin = "0";
  el.style.maxHeight = "none";
  el.style.minWidth = "0";
  el.style.aspectRatio = "auto";
  el.style.overflow = "hidden";
}

export function unpinVideoRect(el: HTMLElement) {
  el.classList.remove("is-morphing");
  for (const prop of PIN_PROPS) el.style.removeProperty(prop);
}

export function pinCardRect(el: HTMLElement, rect: Rect) {
  el.classList.add("is-video-morphing");
  el.classList.remove("is-video-opening");
  el.style.position = "fixed";
  el.style.left = `${rect.left}px`;
  el.style.top = `${rect.top}px`;
  el.style.width = `${rect.width}px`;
  el.style.height = `${rect.height}px`;
  el.style.zIndex = "120";
  el.style.margin = "0";
  el.style.maxHeight = "none";
  el.style.maxWidth = "none";
  el.style.minWidth = "0";
  el.style.overflow = "hidden";
  el.style.borderRadius = CARD_RADIUS;
}

export function unpinCardRect(el: HTMLElement) {
  el.classList.remove("is-video-morphing", "is-video-opening");
  for (const prop of PIN_PROPS) el.style.removeProperty(prop);
}

export async function morphVideoRect(el: HTMLElement, from: Rect, to: Rect, closing = false): Promise<void> {
  pinVideoRect(el, from);
  if (prefersReducedVideoMotion() || rectsNear(from, to)) {
    pinVideoRect(el, to);
    return;
  }
  await animateOnce(el, videoMorphKeyframes(from, to), {
    duration: closing ? MOTION.closeMs : MOTION.openMs,
    easing: MOTION.ease,
  });
  pinVideoRect(el, to);
}

export async function morphCardRect(el: HTMLElement, from: Rect, to: Rect, closing = false): Promise<void> {
  pinCardRect(el, from);
  if (prefersReducedVideoMotion() || rectsNear(from, to)) {
    pinCardRect(el, to);
    return;
  }
  await animateOnce(el, videoMorphKeyframes(from, to), {
    duration: closing ? MOTION.closeMs : MOTION.openMs,
    easing: MOTION.ease,
  });
  pinCardRect(el, to);
}
