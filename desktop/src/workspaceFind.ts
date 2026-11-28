import { useMemo, useSyncExternalStore } from "react";
import { useAppPick, type AppState } from "./store";
import { isMultiLayout } from "./threadLayout";
import { findHitsInThreads } from "./threadFind";

type WorkspaceFind = {
  open: boolean;
  query: string;
  index: number;
  focusNonce: number;
};

const listeners = new Set<() => void>();

let find: WorkspaceFind = {
  open: false,
  query: "",
  index: 0,
  focusNonce: 0,
};

function emit() {
  for (const listener of listeners) listener();
}

function commit(next: WorkspaceFind) {
  find = next;
  emit();
}

export function subscribeWorkspaceFind(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getWorkspaceFind() {
  return find;
}

export function visibleThreadIDs(state: Pick<AppState, "threadLayout" | "selectedID">): string[] {
  if (isMultiLayout(state.threadLayout) && state.threadLayout) return [...state.threadLayout.ids];
  return state.selectedID ? [state.selectedID] : [];
}

export function openWorkspaceFind(query?: string) {
  commit({
    ...find,
    open: true,
    query: query ?? find.query,
    index: query !== undefined ? 0 : find.index,
    focusNonce: find.focusNonce + 1,
  });
}

export function closeWorkspaceFind() {
  commit({ open: false, query: "", index: 0, focusNonce: find.focusNonce });
}

export function setWorkspaceFindQuery(query: string) {
  commit({ ...find, query, index: 0 });
}

export function stepWorkspaceFind(delta: number, hitCount: number) {
  if (!find.open) {
    openWorkspaceFind();
    return;
  }
  if (hitCount === 0) return;
  const index = (find.index + delta + hitCount) % hitCount;
  commit({ ...find, index });
}

const FIND_KEYS = ["threadLayout", "selectedID", "messages"] as const;

export function useWorkspaceFind() {
  const state = useAppPick(FIND_KEYS);
  const snapshot = useSyncExternalStore(subscribeWorkspaceFind, getWorkspaceFind, getWorkspaceFind);
  const ids = visibleThreadIDs(state);
  const hits = useMemo(() => {
    if (!snapshot.open) return [];
    return findHitsInThreads(
      ids.map((conversationID) => ({
        conversationID,
        messages: state.messages[conversationID] ?? [],
      })),
      snapshot.query,
    );
  }, [snapshot.open, snapshot.query, ids.join("|"), state.messages]);
  const index = hits.length === 0 ? 0 : snapshot.index % hits.length;
  const current = hits[index] ?? null;
  return { ...snapshot, hits, index, current };
}
