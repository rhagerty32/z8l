/**
 * Thread list geometry for the virtualized list.
 *
 * Every conversation row is exactly `CONV_ROW_HEIGHT` tall. Change that one number (or the matching
 * `--conv-row-height` custom property it feeds) when the row markup changes. Rows are absolutely
 * placed, so only the rows near the viewport, plus any row that must stay mounted, are in the DOM.
 */

/** Height of one conversation row in px, border included. Fed to CSS as `--conv-row-height`. */
export const CONV_ROW_HEIGHT = 47;

/** Rows kept mounted above and below the viewport. */
export const LIST_OVERSCAN_ROWS = 6;

export type RowWindow = { start: number; end: number };

export type RowWindowInput = {
  scrollTop: number;
  viewportHeight: number;
  /** Distance from the top of the scroll content to the first row (the pinned grid sits above). */
  offset: number;
  rowHeight: number;
  count: number;
  overscan?: number;
};

/** Half-open range `[start, end)` of row indexes that touch the viewport, widened by the overscan. */
export function rowWindow(input: RowWindowInput): RowWindow {
  const { rowHeight, count } = input;
  const overscan = input.overscan ?? LIST_OVERSCAN_ROWS;
  if (count <= 0 || rowHeight <= 0) return { start: 0, end: 0 };
  const top = input.scrollTop - input.offset;
  const bottom = top + Math.max(0, input.viewportHeight);
  const first = Math.floor(top / rowHeight);
  const last = Math.ceil(bottom / rowHeight);
  const start = Math.min(count, Math.max(0, first - overscan));
  const end = Math.min(count, Math.max(start, last + overscan));
  return { start, end };
}

/**
 * Indexes to render: the window plus rows that must stay mounted (the open row, the focused row,
 * a row with its menu open or being renamed), ascending and unique.
 */
export function renderedIndexes(window: RowWindow, keepAlive: ReadonlyArray<number | null | undefined>, count: number): number[] {
  const out: number[] = [];
  // The window state can be one render behind a list that just shrank, so clamp it to what exists.
  const end = Math.min(window.end, count);
  for (let i = window.start; i < end; i++) out.push(i);
  const extra = new Set<number>();
  for (const index of keepAlive) {
    if (index == null || index < 0 || index >= count) continue;
    if (index >= window.start && index < end) continue;
    extra.add(index);
  }
  if (extra.size === 0) return out;
  return [...out, ...extra].sort((a, b) => a - b);
}

/** New `scrollTop` that brings row `index` fully into view with the least movement, or null if it already is. */
export function revealScrollTop(input: {
  index: number;
  rowHeight: number;
  offset: number;
  scrollTop: number;
  viewportHeight: number;
}): number | null {
  const rowTop = input.offset + input.index * input.rowHeight;
  const rowBottom = rowTop + input.rowHeight;
  if (rowTop < input.scrollTop) return Math.max(0, rowTop);
  if (rowBottom > input.scrollTop + input.viewportHeight) return Math.max(0, rowBottom - input.viewportHeight);
  return null;
}

/** Total height of the row area. */
export function rowsHeight(count: number, rowHeight: number): number {
  return Math.max(0, count) * rowHeight;
}

/** Map of conversation id to its position in the list. */
export function indexById(ids: readonly string[]): Map<string, number> {
  const map = new Map<string, number>();
  ids.forEach((id, index) => map.set(id, index));
  return map;
}
