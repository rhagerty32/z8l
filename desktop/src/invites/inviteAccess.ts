/**
 * Calendar access as the invite chips and cards see it: none, read (calendar.readonly, granted from
 * Spaces before calendar.events existed) or events (RSVP works). One small store so every row
 * re-renders together after Connect Calendar.
 */
import { useSyncExternalStore } from "react";
import { desktopAPI } from "../desktopApi";
import type { CalendarAccessLevel } from "./inviteFormat";

export type InviteAccessState = {
  access: CalendarAccessLevel;
  pending: boolean;
  error: string | null;
  loaded: boolean;
};

let state: InviteAccessState = { access: "none", pending: false, error: null, loaded: false };
const listeners = new Set<() => void>();

function set(next: Partial<InviteAccessState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export function getInviteAccess(): InviteAccessState {
  return state;
}

export function subscribeInviteAccess(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useInviteAccess(): InviteAccessState {
  return useSyncExternalStore(subscribeInviteAccess, getInviteAccess, getInviteAccess);
}

/** Older main processes only send `granted`: that grant was calendar.readonly. */
export function accessFromStatus(status: { granted: boolean; access?: CalendarAccessLevel } | null | undefined): CalendarAccessLevel {
  if (!status) return "none";
  if (status.access === "none" || status.access === "read" || status.access === "events") return status.access;
  return status.granted ? "read" : "none";
}

let loading: Promise<void> | null = null;
let previewLocked = false;
/** Bumped by every forced read; an older answer that lands later is dropped. */
let generation = 0;

/**
 * Read the grant from the main process. Calls while one is in flight share it, except `force`
 * (right after Connect Calendar): that one always asks again, and a slower pre-grant answer that
 * lands after it cannot put the rows back to "Connect Calendar".
 */
export function refreshInviteAccess(force = false): Promise<void> {
  const api = desktopAPI();
  if (previewLocked) return Promise.resolve();
  if (!api?.calendarStatus) {
    set({ loaded: true });
    return Promise.resolve();
  }
  if (loading && !force) return loading;
  const mine = ++generation;
  const run = api
    .calendarStatus()
    .then((status) => {
      if (mine === generation) set({ access: accessFromStatus(status), loaded: true });
    })
    .catch(() => {
      if (mine === generation) set({ loaded: true });
    })
    .finally(() => {
      if (loading === run) loading = null;
    });
  loading = run;
  return run;
}

/** For UI preview fixtures and tests. */
export function setInviteAccessForPreview(access: CalendarAccessLevel): void {
  previewLocked = true;
  set({ access, loaded: true });
}

/**
 * Connect Calendar / the RSVP upgrade: incremental consent for calendar.events on the same Google
 * account. Gmail access stays as it is.
 */
export async function grantInviteCalendar(): Promise<boolean> {
  const api = desktopAPI();
  if (!api?.calendarGrant) {
    set({ error: "Calendar needs the desktop app." });
    return false;
  }
  set({ pending: true, error: null });
  try {
    const result = await api.calendarGrant();
    if (!result.ok) {
      set({ pending: false, error: result.error });
      return false;
    }
    set({ pending: false });
    await refreshInviteAccess(true);
    return true;
  } catch (error) {
    set({ pending: false, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

let started = false;

/** Load once and re-check when the window comes back (the grant may have changed in Settings). */
export function startInviteAccess(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  void refreshInviteAccess();
  window.addEventListener("focus", () => void refreshInviteAccess());
}

export type InviteDayFixture = { windowStartMs: number; windowEndMs: number; blocks: { id: string; title: string; startMs: number; endMs: number; self?: boolean; conflict?: boolean }[] };
const previewDays = new Map<string, InviteDayFixture>();

/** UI preview: day views by invite UID, so screenshots show the grid without Google. */
export function setInvitePreviewDays(days: Record<string, InviteDayFixture>): void {
  previewDays.clear();
  for (const [uid, day] of Object.entries(days)) {
    previewDays.set(uid, day);
    // Rows in the preview know what an opened card would find.
    noteInviteConflict(uid, day.blocks.some((b) => b.conflict && !b.self));
  }
}

export function invitePreviewDay(uid: string): InviteDayFixture | undefined {
  return previewDays.get(uid);
}

/**
 * Conflicts the cards found when they read an invite's day from Calendar, by UID, so the row pill can
 * say "Conflict" too. Rows never fetch the day themselves (one Calendar call per visible row is too
 * many); a row learns about a conflict once its card has been opened in this session.
 */
const conflicts = new Map<string, boolean>();
const conflictListeners = new Set<() => void>();
let conflictVersion = 0;

export function noteInviteConflict(uid: string, conflict: boolean): void {
  if ((conflicts.get(uid) ?? false) === conflict && conflicts.has(uid)) return;
  conflicts.set(uid, conflict);
  conflictVersion += 1;
  for (const listener of conflictListeners) listener();
}

export function inviteConflict(uid: string): boolean {
  return conflicts.get(uid) ?? false;
}

function subscribeConflicts(listener: () => void): () => void {
  conflictListeners.add(listener);
  return () => conflictListeners.delete(listener);
}

export function useInviteConflict(uid: string): boolean {
  useSyncExternalStore(subscribeConflicts, () => conflictVersion, () => conflictVersion);
  return inviteConflict(uid);
}
