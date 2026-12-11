import { accessFromStatus, refreshInviteAccess } from "../invites/inviteAccess";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { desktopAPI } from "../desktopApi";
import { getState as getAppState } from "../store";
import type { Conversation, Message } from "../types";
import type { CalendarAccess, CalendarEvent, Space, SpaceRules, SpaceTab, SpaceThumb } from "./spaceTypes";
import { emptyBackfill, emptyRules } from "./spaceTypes";
import { sanitizeEvents, sanitizeSpace } from "./spaceSanitize";
import { sanitizeRules } from "./spaceRules";
import { defaultThumb, reconcileThumb } from "./spaceThumb";
import { finishHistory, finishLocal, pendingQueries, recordPage, resetBackfill, resumeStatus, startLocal } from "./spaceBackfill";
import { matchSpace, type SpaceSource } from "./spaceMatch";
import { canSync, liveSpaces, mergeCloud, spaceToRow } from "./spaceCloud";

export type SpacesState = {
  loaded: boolean;
  spaces: Space[];
  selectedId: string | null;
  tab: SpaceTab;
  configuring: boolean;
  /** The open thread was chosen from Open loops, so the reader offers a way back. */
  loopReturn: boolean;
  listQuery: string;
  listSearchOpen: boolean;
  calendar: CalendarAccess;
  events: CalendarEvent[];
  eventsFetchedAt: number | null;
  /** UI preview: fixtures, nothing written to disk. */
  preview: boolean;
  /** Bytes spaces.sqlite takes. */
  dbBytes: number;
  /** UI preview: bundled icons per domain, so screenshots never hit the network. */
  domainIcons: Record<string, string>;
  /** Header-only messages per thread from the local mail cache. The mail store keeps only the open thread's messages. */
  meta: Record<string, Message[]>;
  /** lastMessageAt each meta entry was read at, so a new message re-reads the thread. */
  metaStamp: Record<string, string>;
  /** Supabase sync for this Google account. "off" when Supabase is not configured or signed out. */
  cloud: SpacesCloudState;
};

export type SpacesCloudState = {
  status: "off" | "syncing" | "synced" | "offline" | "error";
  lastSyncedAt: number | null;
  error: string | null;
};

const LOCAL_KEY = "z8l.spaces.v1";
const ICON_KEY = "z8l.spaceIcons.v1";

function readStoredIcons(): Record<string, string> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = JSON.parse(localStorage.getItem(ICON_KEY) ?? "{}") as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [domain, src] of Object.entries(raw)) {
      if (typeof src === "string" && src.startsWith("data:image/") && src.length < 200_000) out[domain] = src;
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredIcons(icons: Record<string, string>): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(ICON_KEY, JSON.stringify(icons));
  } catch {
    /* a full disk cache still serves the next launch through the main process */
  }
}

const iconJobs = new Map<string, Promise<void>>();

/** Fetch a domain icon once. A saved copy is reused and shown on the next launch with no network. */
export function ensureDomainIcon(domain: string): void {
  if (!domain || state.preview || state.domainIcons[domain] || iconJobs.has(domain)) return;
  const api = desktopAPI();
  if (!api?.spacesDomainIcon) return;
  const job = api
    .spacesDomainIcon(domain)
    .then((src) => {
      if (!src || !src.startsWith("data:image/") || state.preview) return;
      const domainIcons = { ...state.domainIcons, [domain]: src };
      set({ domainIcons });
      writeStoredIcons(domainIcons);
    })
    .catch(() => {});
  iconJobs.set(domain, job);
}

let state: SpacesState = {
  loaded: false,
  spaces: [],
  selectedId: null,
  tab: "overview",
  configuring: false,
  loopReturn: false,
  listQuery: "",
  listSearchOpen: false,
  calendar: { granted: false, dismissed: false, pending: false, error: null },
  events: [],
  eventsFetchedAt: null,
  preview: false,
  dbBytes: 0,
  cloud: { status: "off", lastSyncedAt: null, error: null },
  domainIcons: readStoredIcons(),
  meta: {},
  metaStamp: {},
};

const listeners = new Set<() => void>();

export function getSpacesState(): SpacesState {
  return state;
}

function set(patch: Partial<SpacesState> | ((prev: SpacesState) => Partial<SpacesState>)) {
  const next = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export function subscribeSpaces(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSpaces<T>(selector: (s: SpacesState) => T): T {
  const ref = useRef(selector);
  ref.current = selector;
  const get = useCallback(() => ref.current(state), []);
  return useSyncExternalStore(subscribeSpaces, get, get);
}

/** The signed-in address and its aliases. Strictly one account. */
export function selfAddresses(): string[] {
  const app = getAppState();
  return [app.account?.email, app.google?.email, ...(app.account?.selfEmails ?? [])].filter((e): e is string => Boolean(e)).map((e) => e.toLowerCase());
}

export function spaceSource(): SpaceSource {
  const app = getAppState();
  return {
    conversations: app.conversations,
    messages: app.messages,
    people: app.people,
    gmailLabels: app.gmailLabels,
    self: selfAddresses(),
    events: state.calendar.granted || state.preview ? state.events : [],
  };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function persist() {
  if (state.preview) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const api = desktopAPI();
    if (api?.spacesSave) {
      void api.spacesSave(state.spaces).then((result) => {
        if (!result.ok) console.warn("[z8l] spaces save failed:", result.error);
      });
    } else {
      try {
        localStorage.setItem(LOCAL_KEY, JSON.stringify(state.spaces));
      } catch {
        // Storage full or blocked: Spaces still work for this session.
      }
    }
  }, 250);
}

function patchSpace(id: string, fn: (space: Space) => Space) {
  set((prev) => ({ spaces: prev.spaces.map((space) => (space.id === id ? fn(space) : space)) }));
  persist();
}

export function spaceById(id: string | null): Space | null {
  return state.spaces.find((space) => space.id === id) ?? null;
}

/** UUID v4: the Supabase primary key. */
function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  hex[12] = "4";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A user edit: bumps updatedAt so sync keeps it, saves locally, then pushes to Supabase. */
function editSpace(id: string, fn: (space: Space) => Space) {
  patchSpace(id, (s) => ({ ...fn(s), updatedAt: Math.max(Date.now(), s.updatedAt + 1) }));
  scheduleCloudPush();
}

/** Load once. Spaces that were mid-build when the app quit pick up from their saved cursors. */
export async function loadSpaces(): Promise<void> {
  if (state.loaded) return;
  const api = desktopAPI();
  let spaces: Space[] = [];
  let events: CalendarEvent[] = [];
  let dismissed = false;
  let fetchedAt: number | null = null;
  if (api?.spacesLoad) {
    try {
      const snap = await api.spacesLoad();
      spaces = snap.spaces.map(sanitizeSpace).filter((s): s is Space => Boolean(s));
      events = sanitizeEvents(snap.events);
      dismissed = snap.calendarDismissed;
      fetchedAt = snap.eventsFetchedAt;
    } catch {
      // fall through with nothing
    }
  } else {
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]");
      spaces = (Array.isArray(raw) ? raw : []).map(sanitizeSpace).filter((s): s is Space => Boolean(s));
    } catch {
      spaces = [];
    }
  }
  if (state.loaded) return;
  const status = await api?.calendarStatus?.().catch(() => ({ granted: false }));
  const granted = status?.granted ?? false;
  const rsvp = accessFromStatus(status) === "events";
  spaces = spaces.map((space) => ({ ...space, backfill: resumeStatus(space.backfill) }));
  set({
    loaded: true,
    spaces,
    selectedId: liveSpaces(spaces)[0]?.id ?? null,
    events,
    eventsFetchedAt: fetchedAt,
    calendar: { ...state.calendar, granted, rsvp, dismissed },
  });
  void api?.spacesBytes?.().then((dbBytes) => set({ dbBytes }), () => {});
  for (const domain of new Set(spaces.flatMap((space) => space.rules.domains))) ensureDomainIcon(domain);
  void syncCloud();
  // Edits on another Mac show up within minutes, and right away when this window comes back.
  if (typeof window !== "undefined" && api?.spacesCloudPull) {
    window.setInterval(() => void syncCloud(), 5 * 60_000);
    window.addEventListener("focus", () => {
      if (!state.cloud.lastSyncedAt || Date.now() - state.cloud.lastSyncedAt > 60_000) void syncCloud();
    });
  }
  for (const space of liveSpaces(spaces)) if (space.backfill.status === "history") void runHistory(space.id);
  if (granted && (!fetchedAt || Date.now() - fetchedAt > 30 * 60_000)) void refreshCalendar();
}

let metaInFlight = false;
let metaQueued: Conversation[] | null = null;

/**
 * Reads header-only messages for these threads from the main process when they are missing or
 * changed since the last read. Batches of 500; one request in flight, the newest ask queued.
 */
export async function loadThreadMeta(threads: Conversation[]): Promise<void> {
  if (state.preview) return;
  const api = desktopAPI();
  if (!api?.spacesThreadMeta) return;
  if (metaInFlight) {
    metaQueued = threads;
    return;
  }
  const stale = threads.filter((t) => state.metaStamp[t.id] !== t.lastMessageAt);
  if (!stale.length) return;
  metaInFlight = true;
  try {
    for (let i = 0; i < stale.length; i += 500) {
      const batch = stale.slice(i, i + 500);
      const got = await api.spacesThreadMeta(batch.map((t) => t.id));
      set((prev) => {
        const meta = { ...prev.meta };
        const metaStamp = { ...prev.metaStamp };
        for (const t of batch) {
          metaStamp[t.id] = t.lastMessageAt;
          if (got[t.id]?.length) meta[t.id] = got[t.id];
        }
        return { meta, metaStamp };
      });
    }
  } catch {
    /* screens fall back to each thread's list face */
  } finally {
    metaInFlight = false;
    const next = metaQueued;
    metaQueued = null;
    if (next) void loadThreadMeta(next);
  }
}

/** UI preview only: seed fixtures without touching disk. */
export function seedSpacesPreview(seed: Partial<SpacesState>): void {
  set({ ...seed, loaded: true, preview: true });
}

export const spacesActions = {
  select(id: string) {
    set({ selectedId: id, configuring: false, tab: state.selectedId === id ? state.tab : "overview" });
  },
  /** Sidebar drag order. Tombstones stay after the live list. This Mac only. */
  reorder(ids: string[]) {
    set((prev) => {
      const byId = new Map(prev.spaces.map((space) => [space.id, space]));
      const seen = new Set<string>();
      const next: Space[] = [];
      for (const id of ids) {
        const space = byId.get(id);
        if (!space || seen.has(id)) continue;
        seen.add(id);
        next.push(space);
      }
      for (const space of prev.spaces) {
        if (seen.has(space.id)) continue;
        next.push(space);
      }
      return { spaces: next };
    });
    persist();
  },
  setTab(tab: SpaceTab) {
    set({ tab, configuring: false, loopReturn: false });
  },
  /** Open a thread from the Open loops list. The reader shows a way back. */
  openLoop() {
    set({ tab: "threads", configuring: false, loopReturn: true });
  },
  backToLoops() {
    set({ tab: "overview", configuring: false, loopReturn: false });
  },
  configure(open: boolean) {
    set({ configuring: open, tab: open ? "configure" : state.tab === "configure" ? "overview" : state.tab });
  },
  setListQuery(listQuery: string) {
    set({ listQuery });
  },
  toggleListSearch(open?: boolean) {
    const next = open ?? !state.listSearchOpen;
    set({ listSearchOpen: next, ...(next ? {} : { listQuery: "" }) });
  },

  /** "+ New Space": a blank Space opens straight into Configure. */
  create(name = "New Space", rules: SpaceRules = emptyRules()): string {
    const now = Date.now();
    const clean = sanitizeRules(rules);
    const space: Space = {
      id: newId(),
      name,
      description: "",
      thumb: defaultThumb(name, clean.domains),
      rules: clean,
      muted: [],
      pins: [],
      closedLoops: [],
      note: "",
      offlineAttachments: false,
      createdAt: now,
      updatedAt: now,
      backfill: emptyBackfill(),
    };
    set((prev) => ({ spaces: [space, ...prev.spaces], selectedId: space.id, tab: "configure", configuring: true, listQuery: "" }));
    persist();
    scheduleCloudPush();
    if (clean.domains.length || clean.emails.length || clean.keywordRules.length) void buildSpace(space.id);
    return space.id;
  },

  rename(id: string, name: string) {
    const trimmed = name.trim().slice(0, 80);
    if (!trimmed) return;
    editSpace(id, (s) => ({ ...s, name: trimmed }));
  },

  describe(id: string, description: string) {
    editSpace(id, (s) => ({ ...s, description: description.slice(0, 300) }));
  },

  /** Change rules. Only rules Gmail has not searched yet are backfilled; the local pass re-runs at once. */
  setRules(id: string, fn: (rules: SpaceRules) => SpaceRules) {
    const before = spaceById(id);
    if (!before) return;
    const rules = sanitizeRules(fn(before.rules));
    editSpace(id, (s) => {
      const next = { ...s, rules };
      return { ...next, thumb: s.thumb.kind === "monogram" && rules.domains.length && !before.rules.domains.length ? defaultThumb(s.name, rules.domains) : reconcileThumb(next) };
    });
    void buildSpace(id);
  },

  setThumb(id: string, thumb: SpaceThumb) {
    editSpace(id, (s) => ({ ...s, thumb }));
  },

  /** "+ Add to Space" on People: adds that one address to Configure. */
  addEmail(id: string, email: string) {
    spacesActions.setRules(id, (r) => ({ ...r, emails: [...r.emails, email.toLowerCase()] }));
    editSpace(id, (s) => ({ ...s, muted: s.muted.filter((m) => m !== email.toLowerCase()) }));
  },

  /** Mute hides the person under "Also in threads" without changing the Space. */
  mute(id: string, email: string, muted = true) {
    const key = email.toLowerCase();
    editSpace(id, (s) => ({ ...s, muted: muted ? [...new Set([...s.muted, key])] : s.muted.filter((m) => m !== key) }));
  },

  pin(id: string, pin: Space["pins"][number]) {
    editSpace(id, (s) => (s.pins.some((p) => p.kind === pin.kind && p.id === pin.id) ? s : { ...s, pins: [...s.pins, pin].slice(-3) }));
  },

  unpin(id: string, pinId: string) {
    editSpace(id, (s) => ({ ...s, pins: s.pins.filter((p) => p.id !== pinId) }));
  },

  /** Hide these loops until a newer message arrives on the thread. */
  closeLoops(id: string, items: { id: string; at: string }[]) {
    if (!items.length) return;
    editSpace(id, (s) => {
      const map = new Map((s.closedLoops ?? []).map((item) => [item.id, item.at]));
      for (const item of items) {
        const prev = map.get(item.id);
        if (!prev || Date.parse(item.at) >= Date.parse(prev)) map.set(item.id, item.at);
      }
      const closedLoops = [...map].slice(-500).map(([loopId, at]) => ({ id: loopId, at }));
      return { ...s, closedLoops };
    });
  },

  setNote(id: string, note: string) {
    editSpace(id, (s) => ({ ...s, note: note.slice(0, 4000), noteEditedAt: Date.now() }));
  },

  setOfflineAttachments(id: string, on: boolean) {
    editSpace(id, (s) => ({ ...s, offlineAttachments: on }));
  },

  /** Leaves a tombstone so the delete reaches every Mac signed in to this account. */
  remove(id: string) {
    const now = Date.now();
    set((prev) => {
      const spaces = prev.spaces.map((s) => (s.id === id ? { ...s, deletedAt: now, updatedAt: Math.max(now, s.updatedAt + 1) } : s));
      const live = spaces.filter((s) => !s.deletedAt);
      return { spaces, selectedId: prev.selectedId === id ? (live[0]?.id ?? null) : prev.selectedId, configuring: false };
    });
    persist();
    scheduleCloudPush();
  },

  /** "Re-run backfill" rebuilds the Space from scratch. */
  rerun(id: string) {
    patchSpace(id, (s) => ({ ...s, backfill: resetBackfill(s.backfill) }));
    void buildSpace(id);
  },

  async grantCalendar(): Promise<void> {
    const api = desktopAPI();
    if (!api?.calendarGrant) {
      set({ calendar: { ...state.calendar, error: state.preview ? "UI preview mode — Google sign-in is disabled." : "Calendar needs the desktop app." } });
      return;
    }
    set({ calendar: { ...state.calendar, pending: true, error: null } });
    const result = await api.calendarGrant();
    if (!result.ok) {
      set({ calendar: { ...state.calendar, pending: false, error: result.error } });
      return;
    }
    set({ calendar: { ...state.calendar, pending: false, granted: true, rsvp: true, error: null } });
    // Invite chips and cards share the grant: RSVP? and the day view light up together.
    void refreshInviteAccess();
    await refreshCalendar();
  },

  dismissCalendar() {
    set({ calendar: { ...state.calendar, dismissed: true } });
    void desktopAPI()?.calendarDismiss?.(true);
    if (state.cloud.status !== "off") void desktopAPI()?.spacesCloudSettings?.({ calendarBannerDismissed: true });
  },

  /** Pull and push now (Settings, window focus). */
  syncNow() {
    void syncCloud();
  },

  /**
   * Collaborative Spaces: one local Space per shared Space I belong to. The one I created keeps its own id
   * (it was a solo Space first); one I joined is mirrored as `shared:<id>`. Mirrors never sync to my own
   * Supabase rows (canSync needs a UUID). A Space I left or lost goes; a linked solo Space just unlinks.
   */
  mirrorShared(list: { spaceId: string; name: string; description: string; rules: { domains: string[]; emails: string[]; exclusions: string[] }; role: "owner" | "member"; orgDomain: string }[]) {
    if (!state.loaded) return;
    const wanted = new Map(list.map((x) => [x.spaceId, x]));
    const rebuild: string[] = [];
    const now = Date.now();
    set((prev) => {
      const seen = new Set<string>();
      const spaces: Space[] = [];
      for (const space of prev.spaces) {
        const link = space.shared?.spaceId;
        if (!link) {
          spaces.push(space);
          continue;
        }
        const w = wanted.get(link);
        if (!w) {
          if (space.id.startsWith("shared:")) continue;
          const { shared: _drop, ...solo } = space;
          spaces.push(solo);
          continue;
        }
        seen.add(link);
        const rules = sanitizeRules({ ...space.rules, domains: w.rules.domains, emails: w.rules.emails, exclusions: w.rules.exclusions, keywordRules: [] });
        if (JSON.stringify(rules) !== JSON.stringify(space.rules)) rebuild.push(space.id);
        spaces.push({ ...space, name: w.name.slice(0, 80) || space.name, description: w.description.slice(0, 300), rules, shared: { spaceId: link, role: w.role, orgDomain: w.orgDomain } });
      }
      for (const w of list) {
        if (seen.has(w.spaceId)) continue;
        const rules = sanitizeRules({ domains: w.rules.domains, emails: w.rules.emails, exclusions: w.rules.exclusions, keywordRules: [] });
        const id = `shared:${w.spaceId}`;
        spaces.push({
          id,
          name: w.name.slice(0, 80) || "Shared Space",
          description: w.description.slice(0, 300),
          thumb: defaultThumb(w.name, rules.domains),
          rules,
          muted: [],
          pins: [],
          closedLoops: [],
          note: "",
          offlineAttachments: false,
          createdAt: now,
          updatedAt: now,
          backfill: emptyBackfill(),
          shared: { spaceId: w.spaceId, role: w.role, orgDomain: w.orgDomain },
        });
        rebuild.push(id);
      }
      const live = liveSpaces(spaces);
      return { spaces, selectedId: live.some((x) => x.id === prev.selectedId) ? prev.selectedId : (live[0]?.id ?? null) };
    });
    persist();
    for (const id of rebuild) void buildSpace(id);
  },

  /** The solo Space I just shared is now linked to its shared Space on the server. */
  linkShared(id: string, shared: NonNullable<Space["shared"]>) {
    patchSpace(id, (s) => ({ ...s, shared, rules: { ...s.rules, keywordRules: [] } }));
  },

  /** Collaborative Spaces: hand-added threads (exact threads only). */
  setManualThreads(id: string, fn: (ids: string[]) => string[]) {
    patchSpace(id, (s) => {
      const next = [...new Set(fn(s.manualThreads ?? []))].slice(-2000);
      return { ...s, manualThreads: next.length ? next : undefined };
    });
  },

  /** Collaborative Spaces: threads any member excluded (from the server) plus my own pending exclusions. */
  setExcludedThreads(id: string, ids: string[]) {
    const next = [...new Set(ids)].slice(-5000);
    const space = spaceById(id);
    if (!space || JSON.stringify(space.excludedThreads ?? []) === JSON.stringify(next)) return;
    patchSpace(id, (s) => ({ ...s, excludedThreads: next.length ? next : undefined }));
  },
};

let pushTimer: ReturnType<typeof setTimeout> | null = null;
let syncing: Promise<void> | null = null;
let resync = false;
const PUSH_DELAY_MS = 1500;

/** Push a few seconds after the last edit. */
function scheduleCloudPush() {
  if (state.preview || !desktopAPI()?.spacesCloudPush) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void syncCloud();
  }, PUSH_DELAY_MS);
}

/**
 * Pull, merge (newer edit wins), save the merge locally, push what is newer here. Local stays the source
 * for startup and offline use; Supabase makes the same Spaces show up on any Mac signed in to this
 * Google account. Mail never leaves this Mac here: only a Collaborative Space the user joined shares
 * matching messages, through sharedStore.ts and the main process. Calendar events and topic indexes stay.
 */
export function syncCloud(): Promise<void> {
  if (syncing) {
    resync = true;
    return syncing;
  }
  syncing = (async () => {
    try {
      do {
        resync = false;
        await syncOnce();
      } while (resync);
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

async function syncOnce(): Promise<void> {
  const api = desktopAPI();
  if (state.preview || !api?.spacesCloudPull || !api.spacesCloudPush) return;
  set({ cloud: { ...state.cloud, status: "syncing", error: null } });
  const pulled = await api.spacesCloudPull().catch((error: unknown) => ({ ok: false as const, error: String(error) }));
  if (!pulled.ok) {
    const off = "unconfigured" in pulled && pulled.unconfigured;
    const offline = "offline" in pulled && pulled.offline;
    set({ cloud: { ...state.cloud, status: off ? "off" : offline ? "offline" : "error", error: off ? null : pulled.error } });
    return;
  }
  const merged = mergeCloud(state.spaces, pulled.rows, Date.now());
  set((prev) => {
    const live = liveSpaces(merged.spaces);
    const selectedId = live.some((s) => s.id === prev.selectedId) ? prev.selectedId : (live[0]?.id ?? null);
    const dismissed = pulled.settings?.calendarBannerDismissed === true || prev.calendar.dismissed;
    return { spaces: merged.spaces, selectedId, calendar: { ...prev.calendar, dismissed } };
  });
  persist();
  for (const id of merged.rebuild) void buildSpace(id);
  const rows = merged.push.filter(canSync).map(spaceToRow);
  if (rows.length) {
    const pushed = await api.spacesCloudPush(rows).catch((error: unknown) => ({ ok: false as const, error: String(error) }));
    if (!pushed.ok) {
      const offline = "offline" in pushed && pushed.offline;
      set({ cloud: { ...state.cloud, status: offline ? "offline" : "error", error: pushed.error } });
      return;
    }
  }
  set({ cloud: { status: "synced", lastSyncedAt: Date.now(), error: null } });
}

export async function refreshCalendar(): Promise<void> {
  const api = desktopAPI();
  if (!api?.calendarEvents) return;
  const result = await api.calendarEvents();
  if ("events" in result) {
    set({ events: sanitizeEvents(result.events), eventsFetchedAt: Date.now() });
  } else if (result.revoked) {
    set({ events: [], calendar: { ...state.calendar, granted: false, error: result.error } });
  } else {
    set({ calendar: { ...state.calendar, error: result.error } });
  }
}

/** Stage 1 then stage 2. Safe to call again: stage 1 re-runs at once and a running stage 2 picks up the new queries. */
const running = new Map<string, Promise<void>>();

export function buildSpace(id: string): Promise<void> {
  const space = spaceById(id);
  if (!space) return Promise.resolve();
  const started = performance.now();
  patchSpace(id, (s) => ({ ...s, backfill: startLocal(s.backfill, Date.now()) }));
  const found = matchSpace(space, spaceSource()).threads.length;
  const ms = performance.now() - started;
  patchSpace(id, (s) => ({ ...s, backfill: finishLocal(s, found, ms, Date.now()) }));
  return runHistory(id);
}

const BACKFILL_PAUSE_MS = 400;
const RETRY_MS = 30_000;

/** Start the history pass when it is not already running. A failed pass used to exit and leave the placeholders up. */
export function ensureSpaceHistory(id: string): void {
  const space = spaceById(id);
  if (!space || space.deletedAt || space.backfill.status !== "history" || state.preview) return;
  void runHistory(id);
}

function runHistory(id: string): Promise<void> {
  const existing = running.get(id);
  if (existing) return existing;
  const job = (async () => {
    const api = desktopAPI();
    for (;;) {
      const space = spaceById(id);
      if (!space || space.deletedAt || space.backfill.status !== "history" || state.preview) return;
      const queries = pendingQueries(space);
      if (!api?.spacesBackfill || queries.length === 0) {
        if (state.calendar.granted) await refreshCalendar();
        const now = spaceById(id);
        if (!now) return;
        const meetings = matchSpace(now, spaceSource()).meetings.length;
        patchSpace(id, (s) => ({ ...s, backfill: finishHistory(s, meetings, Date.now()) }));
        return;
      }
      const query = queries[0];
      const token = space.backfill.cursors[query];
      let page;
      try {
        page = await api.spacesBackfill({ query, ...(token ? { pageToken: token } : {}), ...(space.shared ? { light: true } : {}) });
      } catch {
        await new Promise((r) => setTimeout(r, RETRY_MS));
        continue;
      }
      if (page.skipped) {
        patchSpace(id, (s) => ({ ...s, backfill: { ...s.backfill, status: "paused" } }));
        return;
      }
      if (page.error && page.retry) {
        await new Promise((r) => setTimeout(r, RETRY_MS));
        continue;
      }
      patchSpace(id, (s) => ({ ...s, backfill: recordPage(s.backfill, query, page.error ? "" : page.next, page.ids.length) }));
      await new Promise((r) => setTimeout(r, BACKFILL_PAUSE_MS));
    }
  })().finally(() => running.delete(id));
  running.set(id, job);
  return job;
}
