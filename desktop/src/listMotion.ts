/**
 * Thread-list entry/exit motion, modeled on t3code's sidebar list motion
 * (pingdotgg/t3code, apps/web/src/components/Sidebar.motion.ts): hand-rolled
 * WAAPI FLIP, no animation library. 150ms ease-out; entering rows fade in
 * while travelling up to 40px, exiting rows fade out as inert clones, and
 * siblings FLIP-slide to their new tops. Reduced motion and bulk changes
 * (>40 fades) skip animation entirely.
 */

// fill "both": the first keyframe applies from the creation frame, so rows
// never paint one unanimated frame before the animation's start tick.
export const LIST_MOTION_TIMING: KeyframeAnimationOptions = { duration: 150, easing: "ease-out", fill: "both" };
export const MAX_FADED_ROWS_PER_UPDATE = 40;
/** Rows travelling farther than this fade instead of sliding across the list. */
export const MAX_SLIDE_ROWS = 4;

export function rowTravel(height: number): number {
  return Math.min(height, 40);
}

export type ListMotionPlan = {
  /** Sibling FLIP: start offset (prevTop - newTop) to animate to 0. */
  moves: { id: string; offset: number }[];
  /** New rows: start offset to fade/slide in from. */
  enters: { id: string; travel: number }[];
  /** Removed rendered rows: ghost-clone top + travel while fading out. */
  exits: { id: string; top: number; travel: number }[];
  fadeCount: number;
};

/**
 * Pure diff between the previous and next row order. `rendered` is the set of
 * ids currently in the DOM (the virtual window); only those animate.
 */
export function planListMotion(input: {
  prevIds: readonly string[];
  nextIds: readonly string[];
  rendered: ReadonlySet<string>;
  prevRendered: ReadonlySet<string>;
  rowHeight: number;
}): ListMotionPlan {
  const { prevIds, nextIds, rendered, prevRendered, rowHeight } = input;
  const prevIndex = new Map(prevIds.map((id, i) => [id, i]));
  const nextSet = new Set(nextIds);
  const moves: ListMotionPlan["moves"] = [];
  const enters: ListMotionPlan["enters"] = [];
  const exits: ListMotionPlan["exits"] = [];

  // Riding delta: the FLIP offset of the nearest retained sibling above, so
  // entering/exiting rows travel with the rows around them (t3code behavior).
  const deltaById = new Map<string, number>();
  nextIds.forEach((id, index) => {
    const prev = prevIndex.get(id);
    if (prev === undefined) return;
    const delta = (prev - index) * rowHeight;
    if (delta !== 0) deltaById.set(id, delta);
  });
  const ridingDelta = (order: readonly string[], index: number): number | undefined => {
    for (let cursor = index - 1; cursor >= 0; cursor--) {
      const delta = deltaById.get(order[cursor]!);
      if (delta !== undefined) return delta;
      if (prevIndex.has(order[cursor]!) && nextSet.has(order[cursor]!)) return 0;
    }
    return undefined;
  };

  nextIds.forEach((id, index) => {
    if (!rendered.has(id)) return;
    const prev = prevIndex.get(id);
    if (prev === undefined) {
      const delta = ridingDelta(nextIds, index);
      enters.push({ id, travel: delta === undefined ? -rowTravel(rowHeight) : delta });
      return;
    }
    const delta = (prev - index) * rowHeight;
    if (delta === 0) return;
    if (Math.abs(delta) > MAX_SLIDE_ROWS * rowHeight) {
      enters.push({ id, travel: delta > 0 ? rowTravel(rowHeight) : -rowTravel(rowHeight) });
    } else {
      moves.push({ id, offset: delta });
    }
  });

  prevIds.forEach((id, index) => {
    if (nextSet.has(id) || !prevRendered.has(id)) return;
    const delta = ridingDelta(prevIds, index);
    exits.push({
      id,
      top: index * rowHeight,
      travel: delta === undefined ? rowTravel(rowHeight) : -delta,
    });
  });

  return { moves, enters, exits, fadeCount: enters.length + exits.length };
}

export function shouldAnimateListMotion(plan: ListMotionPlan, reducedMotion: boolean): boolean {
  return !reducedMotion && plan.fadeCount <= MAX_FADED_ROWS_PER_UPDATE;
}
