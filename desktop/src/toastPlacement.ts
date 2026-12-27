/** Gap from the window edge and from overlapping lower-right chrome. */
export const TOAST_CORNER_GAP_PX = 16;
/** Matches the old list-pane snackbar width so the chrome stays the same size. */
export const TOAST_STACK_MAX_WIDTH_PX = 360;
/** One confirmation row; used when testing overlap with the composer. */
export const TOAST_STACK_MIN_HEIGHT_PX = 40;

/** Reply composer, new-message send bar, and the “new mail” jump pill. */
export const TOAST_OBSTACLE_SELECTOR =
  ".thread-pane > .composer-dock, .compose-new .composer-toolbar, .thread-new-pill, .composer-dictation-pill";

export type Box = { top: number; right: number; bottom: number; left: number };

/**
 * Lower-right of the window. If a composer or floating pill sits on that
 * corner, lift the pile above it so Undo stays clickable.
 */
export function toastCornerStyle(
  obstacles: readonly Box[],
  viewport: { width: number; height: number },
  gap = TOAST_CORNER_GAP_PX,
  stack = { width: TOAST_STACK_MAX_WIDTH_PX, height: TOAST_STACK_MIN_HEIGHT_PX },
): { right: number; bottom: number } {
  const right = gap;
  let bottom = gap;
  const toastRight = viewport.width - right;
  const toastLeft = toastRight - stack.width;
  const maxBottom = Math.max(gap, viewport.height - stack.height - gap);

  let changed = true;
  for (let guard = 0; changed && guard < 8; guard += 1) {
    changed = false;
    const toastBottom = viewport.height - bottom;
    const toastTop = toastBottom - stack.height;
    for (const box of obstacles) {
      if (box.right <= toastLeft || box.left >= toastRight) continue;
      if (box.bottom <= toastTop || box.top >= toastBottom) continue;
      const lift = Math.min(maxBottom, viewport.height - box.top + gap);
      if (lift > bottom) {
        bottom = lift;
        changed = true;
      }
    }
  }

  return { right, bottom };
}
