import { useSyncExternalStore } from "react";

/** Checked list rows. Separate from the open thread (`selectedID`). */
export type ThreadMultiSelect = {
  ids: string[];
  /** Row a shift-extend grows from. */
  anchor: string | null;
};

export const EMPTY_THREAD_MULTI_SELECT: ThreadMultiSelect = { ids: [], anchor: null };

let selection: ThreadMultiSelect = EMPTY_THREAD_MULTI_SELECT;
const listeners = new Set<() => void>();

function sameSelection(a: ThreadMultiSelect, b: ThreadMultiSelect): boolean {
  return a.anchor === b.anchor && a.ids.length === b.ids.length && a.ids.every((id, index) => id === b.ids[index]);
}

export function getThreadMultiSelect(): ThreadMultiSelect {
  return selection;
}

export function subscribeThreadMultiSelect(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setThreadMultiSelect(next: ThreadMultiSelect) {
  if (sameSelection(selection, next)) return;
  selection = next.ids.length === 0 ? EMPTY_THREAD_MULTI_SELECT : next;
  for (const listener of listeners) listener();
}

export function clearThreadMultiSelect() {
  setThreadMultiSelect(EMPTY_THREAD_MULTI_SELECT);
}

/** Checked rows when any are checked, otherwise the single fallback thread. */
export function currentSelectionIds(fallback: string | null): string[] {
  if (selection.ids.length > 0) return [...selection.ids];
  return fallback ? [fallback] : [];
}

export function useThreadMultiSelect(): ThreadMultiSelect {
  return useSyncExternalStore(subscribeThreadMultiSelect, getThreadMultiSelect, getThreadMultiSelect);
}

/** A plain click opens one thread and drops any checked rows. */
export function plainClickSelection(): ThreadMultiSelect {
  return EMPTY_THREAD_MULTI_SELECT;
}

/**
 * Command-click toggles a row. The first modifier click also keeps the thread
 * that was already open, so one click plus Command-click selects both.
 */
export function commandClickSelection(
  state: ThreadMultiSelect,
  id: string,
  openId: string | null,
): ThreadMultiSelect {
  const seeded =
    state.ids.length === 0 && openId && openId !== id ? { ids: [openId], anchor: openId } : state;
  return toggleRow(seeded, id);
}

/** Shift-click checks every visible row from the anchor through the clicked row. */
export function shiftClickSelection(
  state: ThreadMultiSelect,
  visibleIds: string[],
  id: string,
  openId: string | null,
): ThreadMultiSelect {
  const anchor =
    state.anchor && visibleIds.includes(state.anchor)
      ? state.anchor
      : openId && visibleIds.includes(openId)
        ? openId
        : id;
  const start = visibleIds.indexOf(anchor);
  const end = visibleIds.indexOf(id);
  if (start < 0 || end < 0) return { ids: [id], anchor: id };
  const [from, to] = start < end ? [start, end] : [end, start];
  return { ids: visibleIds.slice(from, to + 1), anchor };
}

export function toggleRow(state: ThreadMultiSelect, id: string): ThreadMultiSelect {
  if (!id) return state;
  const ids = state.ids.includes(id) ? state.ids.filter((item) => item !== id) : [...state.ids, id];
  return ids.length === 0 ? EMPTY_THREAD_MULTI_SELECT : { ids, anchor: id };
}

/** Add the focused row and the row `delta` steps away. Does not drop rows already checked. */
export function extendSelection(
  state: ThreadMultiSelect,
  visibleIds: string[],
  focusId: string,
  delta: 1 | -1,
): { selection: ThreadMultiSelect; focusId: string } {
  const index = visibleIds.indexOf(focusId);
  if (index < 0) return { selection: state, focusId };
  const nextIndex = index + delta;
  const anchor = state.anchor && visibleIds.includes(state.anchor) ? state.anchor : focusId;
  const ids = [...state.ids];
  if (!ids.includes(focusId)) ids.push(focusId);
  if (nextIndex < 0 || nextIndex >= visibleIds.length) {
    return { selection: { ids, anchor }, focusId };
  }
  const nextId = visibleIds[nextIndex]!;
  if (!ids.includes(nextId)) ids.push(nextId);
  return { selection: { ids, anchor }, focusId: nextId };
}

export function selectAllVisible(visibleIds: string[], focusId: string | null): ThreadMultiSelect {
  if (visibleIds.length === 0) return EMPTY_THREAD_MULTI_SELECT;
  const anchor = focusId && visibleIds.includes(focusId) ? focusId : visibleIds[0]!;
  return { ids: [...visibleIds], anchor };
}

export function pruneSelection(state: ThreadMultiSelect, visibleIds: string[]): ThreadMultiSelect {
  const keep = new Set(visibleIds);
  const ids = state.ids.filter((id) => keep.has(id));
  const anchor = state.anchor && keep.has(state.anchor) ? state.anchor : (ids[ids.length - 1] ?? null);
  if (ids.length === state.ids.length && anchor === state.anchor) return state;
  return ids.length === 0 ? EMPTY_THREAD_MULTI_SELECT : { ids, anchor };
}

/** Row to land on after the checked rows leave the list: the next survivor, else the previous. */
export function nextFocusAfterRemoval(visibleIds: string[], removedIds: string[]): string | null {
  const gone = new Set(removedIds);
  const indexes = removedIds
    .map((id) => visibleIds.indexOf(id))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b);
  if (indexes.length === 0) return visibleIds.find((id) => !gone.has(id)) ?? null;
  const last = indexes[indexes.length - 1]!;
  for (let i = last + 1; i < visibleIds.length; i++) {
    const id = visibleIds[i]!;
    if (!gone.has(id)) return id;
  }
  const first = indexes[0]!;
  for (let i = first - 1; i >= 0; i--) {
    const id = visibleIds[i]!;
    if (!gone.has(id)) return id;
  }
  return null;
}

export function listPaneHasFocus(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  return active instanceof Element && Boolean(active.closest(".list-pane"));
}

/** Focused list row, or the open thread when focus is elsewhere in the list. */
export function focusedListConversationId(fallback: string | null): string | null {
  if (typeof document !== "undefined") {
    const active = document.activeElement;
    if (active instanceof Element) {
      const rowId = active.closest(".conv-row, .pin-cell")?.getAttribute("data-conversation-id");
      if (rowId) return rowId;
      if (active.closest(".list-pane") && fallback) return fallback;
    }
  }
  return fallback;
}

/** The virtualized list registers itself so other code can bring an unmounted row into view before focusing it. */
type ListViewport = { reveal(id: string): void };
let listViewport: ListViewport | null = null;

export function registerListViewport(next: ListViewport | null) {
  listViewport = next;
}

export function focusListRow(id: string | null) {
  if (!id || typeof document === "undefined") return;
  listViewport?.reveal(id);
  const paint = () => {
    const row = document.querySelector<HTMLElement>(
      `.conv-row[data-conversation-id="${CSS.escape(id)}"], .pin-cell[data-conversation-id="${CSS.escape(id)}"]`,
    );
    if (!row) return;
    row.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
    row.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  paint();
  window.requestAnimationFrame(paint);
}

export function pruneToVisible(visibleIds: string[]) {
  setThreadMultiSelect(pruneSelection(getThreadMultiSelect(), visibleIds));
}
