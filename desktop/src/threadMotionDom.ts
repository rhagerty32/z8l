/**
 * DOM side of thread motion. Entering and leaving timeline rows animate their own height (plus
 * margins), so neighbours reflow smoothly instead of jumping; the row's content fades and slides.
 * Only height/margin (layout of one subtree) and transform/opacity (compositor) are touched, and
 * all reads happen before writes.
 */
import { THREAD_ENTER_SLIDE_PX, THREAD_MOTION_EASING, THREAD_MOTION_MS } from "./threadMotion.ts";

export const MOTION_ROW_ATTR = "data-motion-row";

type Edge = {
  height: number;
  marginTop: number;
  marginBottom: number;
  paddingTop: number;
  paddingBottom: number;
  borderTop: number;
  borderBottom: number;
};

/** Box dimensions that must reach zero for a row to truly vanish (border-box rows cannot shrink below their padding). */
function boxKeyframe(edge: Edge | null) {
  if (!edge) {
    return {
      height: "0px",
      marginTop: "0px",
      marginBottom: "0px",
      paddingTop: "0px",
      paddingBottom: "0px",
      borderTopWidth: "0px",
      borderBottomWidth: "0px",
    };
  }
  return {
    height: `${edge.height}px`,
    marginTop: `${edge.marginTop}px`,
    marginBottom: `${edge.marginBottom}px`,
    paddingTop: `${edge.paddingTop}px`,
    paddingBottom: `${edge.paddingBottom}px`,
    borderTopWidth: `${edge.borderTop}px`,
    borderBottomWidth: `${edge.borderBottom}px`,
  };
}

const running = new WeakMap<HTMLElement, Animation[]>();

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function px(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
}

function readEdges(el: HTMLElement): Edge {
  const cs = getComputedStyle(el);
  return {
    height: el.getBoundingClientRect().height,
    marginTop: px(cs.marginTop),
    marginBottom: px(cs.marginBottom),
    paddingTop: px(cs.paddingTop),
    paddingBottom: px(cs.paddingBottom),
    borderTop: px(cs.borderTopWidth),
    borderBottom: px(cs.borderBottomWidth),
  };
}

function cancelRunning(el: HTMLElement) {
  const list = running.get(el);
  if (!list) return;
  for (const anim of list) anim.cancel();
  running.delete(el);
}

function track(el: HTMLElement, anims: Animation[]) {
  running.set(el, anims);
}

const SLIDE_SELECTOR = ":scope > .bubble-avatar, :scope > .bubble-col, :scope > .branch-rail, :scope > .branch-runs";

/** Content inside a row that slides in with it. Rows without known parts slide as a whole. */
function slideTargets(el: HTMLElement): HTMLElement[] {
  const parts = [...el.querySelectorAll<HTMLElement>(SLIDE_SELECTOR)];
  return parts.length ? parts : [el];
}

type SavedStyle = { overflow: string; height: string; marginTop: string; marginBottom: string };

function saveStyle(el: HTMLElement): SavedStyle {
  return {
    overflow: el.style.overflow,
    height: el.style.height,
    marginTop: el.style.marginTop,
    marginBottom: el.style.marginBottom,
  };
}

function restoreStyle(el: HTMLElement, saved: SavedStyle) {
  el.style.overflow = saved.overflow;
  el.style.height = saved.height;
  el.style.marginTop = saved.marginTop;
  el.style.marginBottom = saved.marginBottom;
}

export type MotionHandle = {
  finished: Promise<void>;
  cancel: () => void;
};

function settle(anims: Animation[]): Promise<void> {
  return Promise.all(anims.map((a) => a.finished.catch(() => undefined))).then(() => undefined);
}

/**
 * Grow a newly-added row from nothing to its natural size while its content fades and slides up
 * from below (toward the composer). Call in a layout effect, before paint.
 */
export function animateRowEnter(el: HTMLElement, options: { slide?: number; duration?: number } = {}): MotionHandle {
  cancelRunning(el);
  const saved = saveStyle(el);
  const edge = readEdges(el);
  const duration = options.duration ?? THREAD_MOTION_MS;
  const slide = options.slide ?? THREAD_ENTER_SLIDE_PX;
  el.style.overflow = "hidden";
  const timing: KeyframeAnimationOptions = { duration, easing: THREAD_MOTION_EASING, fill: "both" };
  const box = el.animate(
    [boxKeyframe(null), boxKeyframe(edge)],
    timing,
  );
  const targets = slideTargets(el);
  const content = targets.map((target) =>
    target.animate(
      [
        { opacity: 0, transform: `translateY(${slide}px)` },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration, easing: THREAD_MOTION_EASING, fill: "both" },
    ),
  );
  const anims = [box, ...content];
  track(el, anims);
  const cleanup = () => {
    for (const anim of anims) anim.cancel();
    restoreStyle(el, saved);
    if (running.get(el) === anims) running.delete(el);
  };
  const finished = settle(anims).then(cleanup);
  return { finished, cancel: cleanup };
}

/**
 * Collapse a leaving row to nothing while it fades. Resolves when the row can unmount.
 * The element is a ghost kept by presence; it is inert while it leaves.
 */
export function animateRowLeave(el: HTMLElement, options: { duration?: number } = {}): MotionHandle {
  cancelRunning(el);
  const edge = readEdges(el);
  const duration = options.duration ?? Math.round(THREAD_MOTION_MS * 0.85);
  el.style.overflow = "hidden";
  el.style.pointerEvents = "none";
  el.setAttribute("aria-hidden", "true");
  el.setAttribute("inert", "");
  const timing: KeyframeAnimationOptions = { duration, easing: THREAD_MOTION_EASING, fill: "both" };
  const box = el.animate(
    [boxKeyframe(edge), boxKeyframe(null)],
    timing,
  );
  const fade = el.animate(
    [
      { opacity: 1, transform: "translateY(0) scale(1)" },
      { opacity: 0, transform: "translateY(4px) scale(0.985)" },
    ],
    { duration: Math.round(duration * 0.8), easing: "ease-out", fill: "both" },
  );
  const anims = [box, fade];
  track(el, anims);
  return {
    finished: settle(anims),
    cancel: () => {
      for (const anim of anims) anim.cancel();
    },
  };
}


