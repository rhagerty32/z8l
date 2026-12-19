/**
 * Smooth expand/collapse for message bodies (Show more / Show less), sender digests, branch runs
 * and quoted text. The toggle is noticed in the capture phase, before React re-renders; the
 * "before" heights are read then. After the commit, a layout effect animates each changed box from
 * its old height to its new one, while a scroll anchor holds the toggled control (or the first
 * visible row) where the reader sees it.
 */
import { THREAD_MOTION_EASING, THREAD_MOTION_MS } from "./threadMotion.ts";
import { prefersReducedMotion } from "./threadMotionDom.ts";
import { holdAnchor, pickViewportAnchor, type ScrollAnchor } from "./threadMotionAnchor.ts";

const TOGGLE_SELECTOR = [
  ".bubble-more",
  '.bubble.is-clamped[data-message-expand="closed"]',
  "[data-digest-toggle]",
  "[data-branch-toggle]:not(:disabled)",
].join(", ");

type Box = {
  el: HTMLElement;
  height: number;
  marginTop: number;
  marginBottom: number;
  paddingTop: number;
  paddingBottom: number;
};

type Pending = {
  scroller: HTMLElement;
  boxes: Box[];
  /** Held while opening: the top of what opens, so new content appears below what was read. */
  owner: HTMLElement;
  ownerOffset: number;
  /** Held while closing when the owner's top is off screen: the control the reader clicked. */
  control: HTMLElement | null;
  controlOffset: number;
  at: number;
};

let pending: Pending | null = null;
let installed = false;

function px(value: string) {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

function readBox(el: HTMLElement): Box {
  const cs = getComputedStyle(el);
  return {
    el,
    height: el.getBoundingClientRect().height,
    marginTop: px(cs.marginTop),
    marginBottom: px(cs.marginBottom),
    paddingTop: px(cs.paddingTop),
    paddingBottom: px(cs.paddingBottom),
  };
}

/** Boxes whose height can change when a toggle in `row` flips. */
function boxesForToggle(target: Element): { scroller: HTMLElement | null; boxes: HTMLElement[]; control: HTMLElement | null } {
  const scroller = target.closest<HTMLElement>(".thread-scroll");
  if (!scroller) return { scroller: null, boxes: [], control: null };
  const more = target.closest<HTMLElement>(".bubble-more");
  const clampedBubble = target.closest<HTMLElement>('.bubble.is-clamped[data-message-expand="closed"]');
  if (more || clampedBubble) {
    const bubble = (more ?? clampedBubble)!.closest<HTMLElement>(".bubble");
    if (!bubble) return { scroller, boxes: [], control: null };
    const body = bubble.querySelector<HTMLElement>(":scope > .message-clamp, :scope > .bubble-rich-mail");
    return { scroller, boxes: body ? [body] : [bubble], control: more ?? bubble };
  }
  const digest = target.closest<HTMLElement>("[data-digest-toggle]");
  if (digest) {
    const box = digest.closest<HTMLElement>(".sender-digest");
    return { scroller, boxes: box ? [box] : [], control: digest };
  }
  const branch = target.closest<HTMLElement>("[data-branch-toggle]");
  if (branch) {
    const box = branch.closest<HTMLElement>(".branch-run") ?? branch.closest<HTMLElement>(".branch-cluster");
    return { scroller, boxes: box ? [box] : [], control: branch };
  }
  return { scroller, boxes: [], control: null };
}

export function recordExpandToggle(target: Element) {
  if (prefersReducedMotion()) return;
  const { scroller, boxes, control } = boxesForToggle(target);
  if (!scroller || boxes.length === 0) return;
  const top = scroller.getBoundingClientRect().top;
  const owner = boxes[0].closest<HTMLElement>(".bubble, .sender-digest, .branch-run, .branch-cluster") ?? boxes[0];
  pending = {
    scroller,
    boxes: boxes.map(readBox),
    owner,
    ownerOffset: owner.getBoundingClientRect().top - top,
    control,
    controlOffset: control ? control.getBoundingClientRect().top - top : 0,
    at: performance.now(),
  };
}

function onExpandClick(event: MouseEvent) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (!target.closest(TOGGLE_SELECTOR)) return;
  // Clicks on links or buttons inside a clamped bubble (attachments etc.) do not expand it.
  if (
    target.closest('.bubble.is-clamped[data-message-expand="closed"]') &&
    !target.closest(".bubble-more") &&
    target.closest("a, button, input, textarea")
  ) {
    return;
  }
  recordExpandToggle(target);
}

function onExpandKey(event: KeyboardEvent) {
  if (event.key !== "Enter" && event.key !== " ") return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (!target.matches("[data-message-expand], [data-digest-toggle], [data-branch-toggle]")) return;
  recordExpandToggle(target);
}

export function installExpandMotion() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("click", onExpandClick, true);
  document.addEventListener("keydown", onExpandKey, true);
}

/** Drop this module's listeners so a hot reload does not leave the old toggle recorder behind. */
export function uninstallExpandMotion() {
  if (!installed || typeof document === "undefined") return;
  installed = false;
  document.removeEventListener("click", onExpandClick, true);
  document.removeEventListener("keydown", onExpandKey, true);
}

const activeBox = new WeakMap<HTMLElement, Animation>();

function animateBox(box: Box, duration: number) {
  const el = box.el;
  if (!el.isConnected) return;
  const prev = activeBox.get(el);
  if (prev) prev.cancel();
  const now = readBox(el);
  if (Math.abs(now.height - box.height) < 1) return;
  const saved = {
    overflow: el.style.overflow,
    height: el.style.height,
    maxHeight: el.style.maxHeight,
  };
  const cs = getComputedStyle(el);
  const border = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
  const contentBox = cs.boxSizing === "content-box";
  const toHeight = contentBox ? now.height - box.paddingTop - box.paddingBottom - border : now.height;
  const fromHeight = contentBox ? box.height - box.paddingTop - box.paddingBottom - border : box.height;
  el.style.overflow = "hidden";
  // Inline start value: a WAAPI animation is not guaranteed to apply its first keyframe before the
  // current style recalc, so pin the old height now and let the animation take over.
  el.style.height = `${Math.max(0, fromHeight)}px`;
  // A collapsed body has a max-height. Lift that cap only after the old height is pinned, or the
  // close slide starts from the already-clipped box.
  el.style.maxHeight = "none";
  const anim = el.animate([{ height: `${Math.max(0, fromHeight)}px` }, { height: `${Math.max(0, toHeight)}px` }], {
    duration,
    easing: THREAD_MOTION_EASING,
  });
  activeBox.set(el, anim);
  const done = () => {
    if (activeBox.get(el) !== anim) return;
    activeBox.delete(el);
    el.style.overflow = saved.overflow;
    el.style.height = saved.height;
    el.style.maxHeight = saved.maxHeight;
  };
  anim.finished.then(done, done);
}

/**
 * Run after each thread commit (layout effect). If a toggle was recorded for this scroller just
 * before, animate the changed boxes and hold the anchor.
 */
export function flushExpandMotion(scroller: HTMLElement | null) {
  const record = pending;
  if (!record || !scroller || record.scroller !== scroller) return;
  pending = null;
  if (performance.now() - record.at > 1000) return;
  const duration = THREAD_MOTION_MS;
  let anchor: ScrollAnchor = { kind: "none" };
  if (record.owner.isConnected) {
    const opening = record.boxes.some((box) => box.el.isConnected && box.el.getBoundingClientRect().height > box.height + 0.5);
    const holdControl = !opening && record.ownerOffset < 0 && record.control?.isConnected;
    const held = holdControl ? record.control! : record.owner;
    anchor = { kind: "element", key: "__held__", offset: holdControl ? record.controlOffset : record.ownerOffset };
    // Animate first so the box is back at its old height before the anchor measures.
    record.boxes.forEach((box) => animateBox(box, duration));
    holdAnchor(scroller, anchor, duration + 40, (key) => (key === "__held__" ? held : null));
    return;
  }
  const rows = [...scroller.querySelectorAll<HTMLElement>("[data-motion-row]")];
  const picked = pickViewportAnchor(scroller, rows, (el) => el.getAttribute("data-motion-row"));
  if (picked) anchor = { kind: "element", ...picked };
  record.boxes.forEach((box) => animateBox(box, duration));
  holdAnchor(scroller, anchor, duration + 40, (key) =>
    scroller.querySelector<HTMLElement>(`[data-motion-row="${CSS.escape(key)}"]`),
  );
}

/**
 * Quoted text behind the "…" toggle lives inside a sandboxed iframe, so the toggle button cannot be
 * an anchor element in the host. The host measures the frame before and after the toggle, animates
 * the iframe height between the two, and holds the button's viewport position by nudging scrollTop.
 */
export function animateQuoteFrame(
  frame: HTMLIFrameElement,
  beforeHeight: number,
  scroller: HTMLElement | null,
  buttonOffsetInFrame: number,
) {
  if (prefersReducedMotion()) return;
  const boxHeight = frame.getBoundingClientRect().height;
  const cs = getComputedStyle(frame);
  const border = px(cs.borderTopWidth) + px(cs.borderBottomWidth);
  const doc = frame.contentDocument;
  const content = doc?.documentElement
    ? Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0) + border
    : boxHeight;
  // The sheet sizes itself from React state, so right after the toggle the frame can still have its
  // old box; the content height is the target.
  const growing = content > beforeHeight + 1;
  const after = growing ? Math.max(content, boxHeight) : Math.min(content, boxHeight);
  if (Math.abs(after - beforeHeight) < 1) return;
  const anim = frame.animate([{ height: `${beforeHeight}px` }, { height: `${after}px` }], {
    duration: THREAD_MOTION_MS,
    easing: THREAD_MOTION_EASING,
  });
  const clear = () => {
    frame.style.transition = savedTransition;
  };
  const savedTransition = frame.style.transition;
  frame.style.transition = "none";
  anim.finished.then(clear, clear);
  if (!scroller) return;
  const buttonTop = () => {
    const button = doc?.querySelector<HTMLElement>("[data-z8l-quote-toggle]");
    if (!button || !frame.isConnected) return null;
    return frame.getBoundingClientRect().top + button.getBoundingClientRect().top;
  };
  const startTop = buttonTop();
  if (startTop === null) return;
  void buttonOffsetInFrame;
  const until = performance.now() + THREAD_MOTION_MS + 40;
  const tick = () => {
    const now = buttonTop();
    if (now === null) return;
    const drift = now - startTop;
    if (Math.abs(drift) > 0.5) scroller.scrollTop += drift;
    if (performance.now() < until) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
