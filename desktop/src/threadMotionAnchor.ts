/**
 * Scroll anchoring for thread motion. Chromium's native scroll anchoring is off on the thread
 * scroller (`overflow-anchor: none`), so motion keeps the reader's place itself:
 *  - pinned to the bottom: follow the bottom while rows grow or collapse;
 *  - reading higher up: hold one anchor row at the same spot in the viewport while rows above it
 *    change size.
 * One rAF loop per scroller; it only writes scrollTop, and only when it drifted.
 */

export type ScrollAnchor =
  | { kind: "bottom" }
  | { kind: "element"; key: string; offset: number }
  | { kind: "none" };

type Loop = {
  anchor: ScrollAnchor;
  raf: number;
  until: number;
  findAnchor: (key: string) => HTMLElement | null;
};

const loops = new WeakMap<HTMLElement, Loop>();

function maxScroll(el: HTMLElement) {
  return Math.max(0, el.scrollHeight - el.clientHeight);
}

export function applyAnchor(scroller: HTMLElement, anchor: ScrollAnchor, findAnchor: (key: string) => HTMLElement | null) {
  if (anchor.kind === "none") return;
  if (anchor.kind === "bottom") {
    const target = maxScroll(scroller);
    if (Math.abs(scroller.scrollTop - target) > 0.5) scroller.scrollTop = target;
    return;
  }
  const el = findAnchor(anchor.key);
  if (!el || !el.isConnected) return;
  const offset = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  const drift = offset - anchor.offset;
  if (Math.abs(drift) > 0.5) scroller.scrollTop = Math.min(maxScroll(scroller), Math.max(0, scroller.scrollTop + drift));
}

/** Start (or extend) holding `anchor` for `durationMs`. */
export function holdAnchor(
  scroller: HTMLElement,
  anchor: ScrollAnchor,
  durationMs: number,
  findAnchor: (key: string) => HTMLElement | null,
) {
  if (anchor.kind === "none") return;
  const now = performance.now();
  let loop = loops.get(scroller);
  if (!loop) {
    loop = { anchor, raf: 0, until: 0, findAnchor };
    loops.set(scroller, loop);
  }
  loop.anchor = anchor;
  loop.findAnchor = findAnchor;
  loop.until = Math.max(loop.until, now + durationMs);
  applyAnchor(scroller, anchor, findAnchor);
  if (loop.raf) return;
  const tick = () => {
    const current = loops.get(scroller);
    if (!current) return;
    applyAnchor(scroller, current.anchor, current.findAnchor);
    if (performance.now() < current.until) {
      current.raf = requestAnimationFrame(tick);
    } else {
      current.raf = 0;
      loops.delete(scroller);
    }
  };
  loop.raf = requestAnimationFrame(tick);
  startResizeWatch(scroller, loop);
}

/**
 * Height animations change layout before requestAnimationFrame callbacks run, so a rAF-only loop
 * corrects one frame late and the anchor visibly wobbles. ResizeObserver fires after layout and
 * before paint, so correcting there keeps the anchor still on every frame.
 */
function startResizeWatch(scroller: HTMLElement, loop: Loop) {
  if (typeof ResizeObserver === "undefined") return;
  const inner = scroller.firstElementChild;
  const ro = new ResizeObserver(() => {
    const current = loops.get(scroller);
    if (!current) {
      ro.disconnect();
      return;
    }
    applyAnchor(scroller, current.anchor, current.findAnchor);
  });
  if (inner) ro.observe(inner);
  for (const child of inner ? [...inner.children] : []) ro.observe(child);
  const stop = () => ro.disconnect();
  (loop as Loop & { stopResize?: () => void }).stopResize = stop;
}

export function releaseAnchor(scroller: HTMLElement) {
  const loop = loops.get(scroller);
  if (!loop) return;
  (loop as Loop & { stopResize?: () => void }).stopResize?.();
  if (loop.raf) cancelAnimationFrame(loop.raf);
  loops.delete(scroller);
}

/**
 * Pick the anchor row: the first motion row whose bottom is below the top edge of the viewport.
 * Returns its key and offset from the viewport top.
 */
export function pickViewportAnchor(
  scroller: HTMLElement,
  rows: readonly HTMLElement[],
  keyOf: (el: HTMLElement) => string | null,
): { key: string; offset: number } | null {
  const top = scroller.getBoundingClientRect().top;
  for (const row of rows) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom <= top + 1) continue;
    const key = keyOf(row);
    if (!key) continue;
    return { key, offset: rect.top - top };
  }
  return null;
}
