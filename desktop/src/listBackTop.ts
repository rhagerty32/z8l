/** Show the control after the reader has moved past this many rows. */
export const BACK_TOP_SHOW_ROWS = 10;
/** Hide it again once the reader is back inside this many rows. */
export const BACK_TOP_HIDE_ROWS = 8;

/** True while the list is far enough down to offer a way back to the first row. */
export function backTopWanted(scrollTop: number, rowHeight: number, shown: boolean): boolean {
  if (!Number.isFinite(scrollTop) || !Number.isFinite(rowHeight) || rowHeight <= 0) return false;
  const rows = scrollTop / rowHeight;
  return shown ? rows > BACK_TOP_HIDE_ROWS : rows > BACK_TOP_SHOW_ROWS;
}
