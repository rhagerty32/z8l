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
  stopResize: (() => void) | null;
};

const loops = new WeakMap<HTMLElement, Loop>();

let applyingAnchor = false;

/** True while applyAnchor is writing scrollTop. The scroll event is not a user move. */
export function isApplyingAnchor(): boolean {
  return applyingAnchor;
}

/** True while a motion loop is still correcting this scroller. */
export function anchorHeld(scroller: HTMLElement): boolean {
  return loops.has(scroller);
}

function writeScrollTop(el: HTMLElement, top: number) {
  if (Math.abs(el.scrollTop - top) <= 0.5) return;
  applyingAnchor = true;
  try {
    el.scrollTop = top;
  } finally {
    applyingAnchor = false;
  }
}

function finishLoop(scroller: HTMLElement, loop: Loop) {
  loop.stopResize?.();
  loop.stopResize = null;
  if (loop.raf) cancelAnimationFrame(loop.raf);
  loop.raf = 0;
  if (loops.get(scroller) === loop) loops.delete(scroller);
}

function maxScroll(el: HTMLElement) {
  return Math.max(0, el.scrollHeight - el.clientHeight);
}

export function applyAnchor(scroller: HTMLElement, anchor: ScrollAnchor, findAnchor: (key: string) => HTMLElement | null) {
  if (anchor.kind === "none") return;
  if (anchor.kind === "bottom") {
    writeScrollTop(scroller, maxScroll(scroller));
    return;
  }
  const el = findAnchor(anchor.key);
  if (!el || !el.isConnected) return;
  const offset = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  const drift = offset - anchor.offset;
  if (Math.abs(drift) > 0.5) writeScrollTop(scroller, Math.min(maxScroll(scroller), Math.max(0, scroller.scrollTop + drift)));
}

/** Start (or extend) holding `anchor` for `durationMs`. */
export function holdAnchor(
  scroller: HTMLElement,
  anchor: ScrollAnchor,
  durationMs: number,
  findAnchor: (key: string) => HTMLElement | null,
) {
  if (anchor.kind === "none") {
    releaseAnchor(scroller);
    return;
  }
  const now = performance.now();
  let loop = loops.get(scroller);
  if (!loop) {
    loop = { anchor, raf: 0, until: 0, findAnchor, stopResize: null };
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
      finishLoop(scroller, current);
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
  loop.stopResize?.();
  loop.stopResize = () => ro.disconnect();
}

export function releaseAnchor(scroller: HTMLElement) {
  const loop = loops.get(scroller);
  if (!loop) return;
  finishLoop(scroller, loop);
}

/**
 * Pick the anchor row: the first motion row whose bottom is below the top edge of the viewport.
 * Returns its key and offset from the viewport top.
 */
/** Offset of `node` inside `scroller`, walking `offsetParent`. No viewport read. */
export function offsetWithin(node: HTMLElement, scroller: HTMLElement): number {
  let y = 0;
  let current: HTMLElement | null = node;
  for (let guard = 0; current && current !== scroller && guard < 12; guard += 1) {
    y += current.offsetTop;
    const parent: Element | null = current.offsetParent;
    current = parent instanceof HTMLElement ? parent : null;
  }
  return y;
}

const scrollAnchorHint = new WeakMap<HTMLElement, number>();

/**
 * The row under the top edge, from scroll offsets. Starts at the last row so a
 * scroll frame does not measure the whole thread.
 */
export function pickScrollAnchor(
  scroller: HTMLElement,
  rows: ArrayLike<HTMLElement>,
  keyOf: (el: HTMLElement) => string | null,
): { key: string; offset: number } | null {
  const count = rows.length;
  if (count === 0) return null;
  const viewTop = scroller.scrollTop + 1;
  const place = (index: number) => {
    const row = rows[index]!;
    const top = offsetWithin(row, scroller);
    return { row, top, bottom: top + row.offsetHeight };
  };
  let index = scrollAnchorHint.get(scroller) ?? 0;
  if (index >= count) index = count - 1;
  let at = place(index);
  if (at.bottom <= viewTop) {
    while (index < count - 1 && at.bottom <= viewTop) {
      index += 1;
      at = place(index);
    }
  } else {
    while (index > 0) {
      const prev = place(index - 1);
      if (prev.bottom <= viewTop) break;
      index -= 1;
      at = prev;
    }
  }
  scrollAnchorHint.set(scroller, index);
  if (at.bottom <= viewTop) return null;
  const key = keyOf(at.row);
  if (!key) return null;
  return { key, offset: at.top - scroller.scrollTop };
}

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
