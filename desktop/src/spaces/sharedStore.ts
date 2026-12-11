/**
 * Collaborative Spaces, renderer state. The snapshot is the main process's cache of what RLS lets me read;
 * every write goes through an allowlisted RPC or spaces-share route in the main process. Mail leaves this
 * Mac only from `sharedSync`, which re-checks every message there (never trust the renderer).
 */
import { useCallback, useRef, useSyncExternalStore } from "react";
import { presentInvite, type PresentedInvite } from "./invitePresent";
import { desktopAPI, type SharedSnapshotWire, type SharedSyncReportWire, type SharedThreadPlanWire } from "../desktopApi";
import { getState as getAppState } from "../store";
import type { Space } from "./spaceTypes";
import { getSpacesState, spaceSource, spacesActions } from "./spacesStore";
import { matchSpace } from "./spaceMatch";
import { spacesPreview } from "../uiPreview";
import { sharedViewOf, workspaceDomain, type SharedSpaceRows, type SharedView, type ThreadFilter } from "./sharedModel";

export const CONSENT_VERSION = 1;

export type SharedModal =
  | { kind: "invite"; localId: string }
  | { kind: "join"; inviteId: string }
  | { kind: "add"; localId: string; threadId: string }
  | { kind: "exclude"; localId: string; threadId: string }
  | { kind: "leave"; localId: string };

export type SharedBody = { status: "loading" } | { status: "ok"; text: string; html?: string } | { status: "archived"; reason: "ttl" | "storage" } | { status: "error"; error: string };

export type SharedState = {
  snapshot: SharedSnapshotWire | null;
  status: "off" | "loading" | "ready" | "error";
  error: string | null;
  reports: Record<string, SharedSyncReportWire>;
  modal: SharedModal | null;
  filters: Record<string, ThreadFilter>;
  bodies: Record<string, SharedBody>;
  /** Teammate-only thread open in the reader (root key), per shared Space. */
  openShared: Record<string, string | null>;
  roster: { email: string; userId: string }[] | null;
  busy: boolean;
  notice: string | null;
  preview: boolean;
  /** This Mac's share, per Space. The server copy is what the other members see. */
  localSync: Record<string, { done: number; total: number; at: number }>;
};

let state: SharedState = {
  snapshot: null,
  status: "off",
  error: null,
  reports: {},
  modal: null,
  filters: {},
  bodies: {},
  openShared: {},
  roster: null,
  busy: false,
  notice: null,
  preview: false,
  localSync: {},
};

const listeners = new Set<() => void>();
function set(patch: Partial<SharedState> | ((prev: SharedState) => Partial<SharedState>)) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  for (const l of listeners) l();
}
export function getSharedState(): SharedState {
  return state;
}
export function subscribeShared(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function useShared<T>(selector: (s: SharedState) => T): T {
  const ref = useRef(selector);
  ref.current = selector;
  const get = useCallback(() => ref.current(state), []);
  return useSyncExternalStore(subscribeShared, get, get);
}

// ---------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------

let viewCache: { snapshot: SharedSnapshotWire | null; people: unknown; views: Map<string, SharedView> } = { snapshot: null, people: null, views: new Map() };

function namesFromPeople(): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of Object.values(getAppState().people ?? {})) {
    if (p && typeof p.email === "string" && typeof p.name === "string" && p.name && p.name !== p.email) out.set(p.email.toLowerCase(), p.name);
  }
  return out;
}

/** The view of shared Space `spaceId` (server uuid), or null when I am not in it. */
export function sharedView(spaceId: string | undefined | null): SharedView | null {
  if (!spaceId || !state.snapshot) return null;
  const people = getAppState().people;
  if (viewCache.snapshot !== state.snapshot || viewCache.people !== people) viewCache = { snapshot: state.snapshot, people, views: new Map() };
  const hit = viewCache.views.get(spaceId);
  if (hit) return hit;
  const rows = state.snapshot.spaces.find((x) => x.space.id === spaceId);
  if (!rows) return null;
  const view = sharedViewOf(rows as SharedSpaceRows, state.snapshot.userId, namesFromPeople());
  viewCache.views.set(spaceId, view);
  return view;
}

export function useSharedView(space: Pick<Space, "shared"> | null | undefined): SharedView | null {
  const snapshot = useShared((s) => s.snapshot);
  void snapshot;
  return sharedView(space?.shared?.spaceId);
}

/** My Google Workspace domain, or null on consumer Gmail (Collaborative Spaces need Workspace). */
export function myOrgDomain(): string | null {
  return workspaceDomain(state.snapshot?.hd ?? null);
}

export function pendingInvites(): PresentedInvite[] {
  const out: PresentedInvite[] = [];
  for (const row of state.snapshot?.invites ?? []) {
    if (row.status != null && row.status !== "pending") continue;
    const invite = presentInvite(row);
    if (invite && (invite.status === "pending" || row.status == null)) out.push(invite);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// Loading and mirroring
// ---------------------------------------------------------------------------------------------------

function mirror(snapshot: SharedSnapshotWire) {
  const list = snapshot.spaces
    .filter((x) => x.me && x.me.status === "active")
    .map((x) => {
      const rules = (x.space.rules ?? {}) as Record<string, unknown>;
      const arr = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);
      return {
        spaceId: String(x.space.id),
        name: String(x.space.name ?? ""),
        description: String(x.space.description ?? ""),
        rules: { domains: arr(rules.domains), emails: arr(rules.emails), exclusions: arr(rules.exclusions) },
        role: (x.me?.role === "owner" ? "owner" : "member") as "owner" | "member",
        orgDomain: String(x.space.org_domain ?? ""),
      };
    });
  spacesActions.mirrorShared(list);
}

let started = false;
let pullTimer: ReturnType<typeof setInterval> | null = null;

/** Start once Spaces are loaded: read the cache, then pull, then keep pulling every two minutes and on focus. */
export async function startShared(): Promise<void> {
  if (started || state.preview || spacesPreview()?.mode.startsWith("shared-")) return;
  const api = desktopAPI();
  if (!api?.sharedSnapshot || !api.sharedPull) return;
  started = true;
  const cached = await api.sharedSnapshot().catch(() => null);
  if (cached) {
    set({ snapshot: cached, status: "ready" });
    mirror(cached);
  }
  await pullShared();
  api.onSpaceSync?.((progress) => {
    set((s) => {
      const localSync = { ...s.localSync };
      if (progress.total <= 0) delete localSync[progress.spaceId];
      else localSync[progress.spaceId] = { done: progress.done, total: progress.total, at: Date.now() };
      return { localSync };
    });
  });
  pullTimer = setInterval(() => void pullShared(), 120_000);
  if (typeof window !== "undefined") window.addEventListener("focus", () => void pullShared());
}

let pulling: Promise<void> | null = null;
export function pullShared(): Promise<void> {
  if (state.preview) return Promise.resolve();
  if (pulling) return pulling;
  const api = desktopAPI();
  if (!api?.sharedPull) return Promise.resolve();
  set((s) => ({ status: s.snapshot ? s.status : "loading" }));
  pulling = (async () => {
    const r = await api.sharedPull!().catch((e: unknown) => ({ ok: false as const, error: String(e) }));
    if (r.ok) {
      set({ snapshot: r.snapshot, status: "ready", error: null });
      mirror(r.snapshot);
    } else {
      set({ status: (r as { unconfigured?: boolean }).unconfigured ? "off" : "error", error: r.error });
    }
  })().finally(() => {
    pulling = null;
  });
  return pulling;
}

export function stopSharedForTests() {
  if (pullTimer) clearInterval(pullTimer);
  pullTimer = null;
  started = false;
}

// ---------------------------------------------------------------------------------------------------
// Sharing my matching mail
// ---------------------------------------------------------------------------------------------------

const syncTimers = new Map<string, ReturnType<typeof setTimeout>>();
/** A newer request arrived while a pass was already waiting, so one more pass runs after it. */
const syncFollow = new Set<string>();
/** Spaces whose first share waits until the exclusions picked before joining are on the server. */
const paused = new Set<string>();

/** Hand my matched threads to the main process. A later call does not postpone a pass that is already waiting. */
export function scheduleSync(space: Space, delayMs = 1500) {
  const spaceId = space.shared?.spaceId;
  if (!spaceId || state.preview || paused.has(spaceId)) return;
  if (syncTimers.has(spaceId)) {
    syncFollow.add(spaceId);
    return;
  }
  syncTimers.set(
    spaceId,
    setTimeout(() => {
      syncTimers.delete(spaceId);
      void syncNow(space.id).finally(() => {
        if (!syncFollow.delete(spaceId)) return;
        const fresh = getSpacesState().spaces.find((s) => s.id === space.id);
        if (fresh) scheduleSync(fresh, 1000);
      });
    }, delayMs),
  );
}

async function syncNow(localId: string) {
  const space = getSpacesState().spaces.find((s) => s.id === localId);
  const spaceId = space?.shared?.spaceId;
  const api = desktopAPI();
  if (!space || !spaceId || !api?.sharedSync || paused.has(spaceId)) return;
  const match = matchSpace({ rules: space.rules, manualThreads: space.manualThreads, excludedThreads: space.excludedThreads }, spaceSource());
  const manual = new Set(space.manualThreads ?? []);
  const faces = match.threads.slice(0, 2000).map((c) => ({ threadId: c.id, subject: c.subject, mailbox: c.mailbox, reason: (manual.has(c.id) ? "manual" : "rule") as "manual" | "rule" }));
  const r = await api.sharedSync(spaceId, faces).catch(() => null);
  if (!r || !("committed" in r)) return;
  const report = r as SharedSyncReportWire;
  set((s) => ({ reports: { ...s.reports, [spaceId]: report } }));
  spacesActions.setExcludedThreads(localId, report.excluded ?? []);
  if (report.committed > 0 || report.unshared > 0) void pullShared();
  if (report.again) {
    const fresh = getSpacesState().spaces.find((s) => s.id === localId);
    const refused = report.refused ?? {};
    const onlyBudget = (refused.budget ?? 0) > 0 && !report.error && (refused.window ?? 0) === 0 && (refused.not_loaded ?? 0) === 0 && (refused.upload_failed ?? 0) === 0;
    if (fresh) scheduleSync(fresh, onlyBudget ? 15 * 60 * 1000 : report.committed > 0 ? 3000 : 20000);
  }
}

/** Hide the threads locally, exclude them on the server by root key, then let sharing start. */
async function applyPreviewExclusions(localId: string, spaceId: string, threadIds: string[]) {
  const api = desktopAPI();
  try {
    if (threadIds.length === 0) return;
    const local = getSpacesState().spaces.find((s) => s.id === localId);
    spacesActions.setExcludedThreads(localId, [...(local?.excludedThreads ?? []), ...threadIds]);
    const convs = new Map(getAppState().conversations.map((c) => [c.id, c]));
    const items: Record<string, unknown>[] = [];
    for (const id of threadIds.slice(0, 200)) {
      const c = convs.get(id);
      const plan = await api?.sharedThread?.(spaceId, id, c?.subject ?? "").catch(() => null);
      if (!plan) continue;
      const last = plan.messages[plan.messages.length - 1];
      items.push({ key_type: "thread", key: plan.rootKey, label: (c?.localTitle || c?.subject || "").slice(0, 200), sender: (last?.fromName ?? "").slice(0, 200), sent_at: last?.sentAt ?? null });
    }
    if (items.length > 0) {
      const r = await route("exclude", { space_id: spaceId, items });
      if (!r.ok) {
        // Stay paused: nothing of this Space is shared until the exclusions are on the server.
        set({ notice: `Couldn’t save your exclusions (${r.error}). Sharing waits until they are saved.` });
        return;
      }
    }
    paused.delete(spaceId);
  } finally {
    if (threadIds.length === 0) paused.delete(spaceId);
    await pullShared();
    const fresh = getSpacesState().spaces.find((s) => s.id === localId);
    if (fresh && !paused.has(spaceId)) scheduleSync(fresh, 200);
  }
}

// ---------------------------------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------------------------------

type Result = { ok: true; data?: unknown } | { ok: false; error: string };

async function rpc(name: string, args: Record<string, unknown>): Promise<Result> {
  const api = desktopAPI();
  if (!api?.sharedRpc) return { ok: false, error: "Collaborative Spaces need the desktop app." };
  const r = await api.sharedRpc(name, args).catch((e: unknown) => ({ ok: false as const, error: String(e) }));
  return r.ok ? { ok: true, data: (r as { data?: unknown }).data } : { ok: false, error: r.error };
}

async function route(name: string, body: Record<string, unknown>): Promise<Result> {
  const api = desktopAPI();
  if (!api?.sharedAction) return { ok: false, error: "Collaborative Spaces need the desktop app." };
  const r = await api.sharedAction(name, body).catch((e: unknown) => ({ ok: false as const, error: String(e) }));
  return r.ok ? { ok: true, data: (r as { data?: unknown }).data } : { ok: false, error: r.error };
}

async function busy<T extends Result>(work: () => Promise<T>, done?: (r: T) => void): Promise<T> {
  if (state.preview) {
    const fake = { ok: true } as T;
    done?.(fake);
    return fake;
  }
  set({ busy: true, notice: null });
  try {
    const r = await work();
    if (!r.ok) set({ notice: r.error });
    else done?.(r);
    return r;
  } finally {
    set({ busy: false });
  }
}

export const sharedActions = {
  open(modal: SharedModal | null) {
    set({ modal, notice: null });
    if (modal?.kind === "invite") void sharedActions.loadRoster();
  },
  setFilter(spaceId: string, filter: ThreadFilter) {
    set((s) => ({ filters: { ...s.filters, [spaceId]: filter } }));
  },
  openSharedThread(spaceId: string, rootKey: string | null) {
    set((s) => ({ openShared: { ...s.openShared, [spaceId]: rootKey } }));
  },

  async loadRoster() {
    if (state.preview) return;
    const r = await rpc("z8l_org_roster", {});
    if (r.ok && Array.isArray(r.data)) {
      set({ roster: (r.data as Record<string, unknown>[]).map((x) => ({ email: String(x.email ?? ""), userId: String(x.user_id ?? "") })) });
    }
  },

  /**
   * Turn a solo Space into a shared one, with my consent (CS3 in create mode). Keyword rules stay solo-only:
   * shared rules are people and domains. Threads excluded in the preview go up before the first share.
   */
  async share(space: Space, excludeThreads: string[] = []): Promise<string | null> {
    if (space.shared) return space.shared.spaceId;
    let id: string | null = null;
    await busy(
      () =>
        rpc("z8l_space_create", {
          p_name: space.name.slice(0, 120) || "Shared Space",
          p_rules: { domains: space.rules.domains, emails: space.rules.emails, exclusions: space.rules.exclusions },
          p_consent_version: CONSENT_VERSION,
          p_description: space.description.slice(0, 400),
        }),
      (r) => {
        if (r.ok && typeof r.data === "string") id = r.data;
      },
    );
    if (!id) return null;
    paused.add(id);
    spacesActions.linkShared(space.id, { spaceId: id, role: "owner", orgDomain: myOrgDomain() ?? "" });
    await pullShared();
    await applyPreviewExclusions(space.id, id, excludeThreads);
    return id;
  },
  /** Owner only: push rule edits made in Configure (debounced by the caller). */
  async setRules(spaceId: string, rules: { domains: string[]; emails: string[]; exclusions: string[] }, name?: string) {
    if (state.preview) return { ok: true } as Result;
    const r = await rpc("z8l_space_set_rules", { p_space: spaceId, p_rules: rules, p_name: name ?? null });
    if (!r.ok) set({ notice: r.error });
    else void pullShared();
    return r;
  },

  async invite(spaceId: string, emails: string[]) {
    return busy(() => rpc("z8l_space_invite", { p_space: spaceId, p_emails: emails }), () => void pullShared());
  },
  async inviteAll(spaceId: string) {
    return busy(() => rpc("z8l_space_invite_all", { p_space: spaceId }), () => void pullShared());
  },
  async resend(inviteId: string) {
    return busy(() => rpc("z8l_space_invite_resend", { p_invite: inviteId }), () => void pullShared());
  },
  async revoke(inviteId: string) {
    return busy(() => rpc("z8l_space_invite_revoke", { p_invite: inviteId }), () => void pullShared());
  },
  async decline(inviteId: string) {
    return busy(() => rpc("z8l_space_decline_invite", { p_invite: inviteId }), () => {
      set({ modal: null });
      void pullShared();
    });
  },

  /** Join with consent; the exclusions picked in the preview go up before the first share. */
  async accept(inviteId: string, spaceId: string, excludeThreads: string[]) {
    paused.add(spaceId);
    const r = await busy(() => rpc("z8l_space_accept_invite", { p_invite: inviteId, p_consent_version: CONSENT_VERSION }));
    if (!r.ok) {
      paused.delete(spaceId);
      return r;
    }
    await pullShared();
    const local = getSpacesState().spaces.find((s) => s.shared?.spaceId === spaceId);
    if (local) await applyPreviewExclusions(local.id, spaceId, excludeThreads);
    set({ modal: null });
    return r;
  },

  /** CS5b: hand-add exact messages of one thread. The thread joins this Space locally too. */
  async addMessages(local: Space, threadId: string, keys: string[]) {
    const spaceId = local.shared?.spaceId;
    if (!spaceId) {
      spacesActions.setManualThreads(local.id, (ids) => [...ids, threadId]);
      set({ modal: null });
      return { ok: true } as Result;
    }
    return busy(
      () => route("manual-add", { space_id: spaceId, msg_keys: keys.slice(0, 200) }),
      () => {
        spacesActions.setManualThreads(local.id, (ids) => [...ids, threadId]);
        set({ modal: null });
        // The main process needs my new manual-add rows before it will share hand-added messages.
        void pullShared().then(() => {
          const fresh = getSpacesState().spaces.find((s) => s.id === local.id);
          if (fresh) scheduleSync(fresh, 100);
        });
      },
    );
  },

  /** CS5c: exclude a whole thread for everyone (by its root key). Solo Spaces just hide it here. */
  async exclude(local: Space, threadId: string, plan: SharedThreadPlanWire | null, label: string, sender: string, sentAt: string) {
    const spaceId = local.shared?.spaceId;
    const hide = () => {
      spacesActions.setManualThreads(local.id, (ids) => ids.filter((x) => x !== threadId));
      spacesActions.setExcludedThreads(local.id, [...(local.excludedThreads ?? []), threadId]);
      set({ modal: null });
    };
    if (!spaceId) {
      hide();
      return { ok: true } as Result;
    }
    if (!plan) return { ok: false, error: "This thread is not loaded yet." } as Result;
    return busy(
      () => route("exclude", { space_id: spaceId, items: [{ key_type: "thread", key: plan.rootKey, label: label.slice(0, 200), sender: sender.slice(0, 200), sent_at: sentAt }] }),
      () => {
        hide();
        void pullShared();
      },
    );
  },

  /** Exclude a teammate-only thread from the shared list (I have no local copy). */
  async excludeShared(spaceId: string, rootKey: string, label: string, sender: string, sentAt: string) {
    return busy(() => route("exclude", { space_id: spaceId, items: [{ key_type: "thread", key: rootKey, label: label.slice(0, 200), sender: sender.slice(0, 200), sent_at: sentAt }] }), () => void pullShared());
  },

  async restore(local: Space, key: string) {
    const spaceId = local.shared?.spaceId;
    if (!spaceId) return { ok: false, error: "not shared" } as Result;
    return busy(() => route("restore", { space_id: spaceId, key }), () => {
      void pullShared().then(() => scheduleSync(local, 100));
    });
  },

  async setContribute(local: Space, on: boolean) {
    const spaceId = local.shared?.spaceId;
    if (!spaceId) return { ok: false, error: "not shared" } as Result;
    return busy(() => route("contribute", { space_id: spaceId, on }), () => {
      void pullShared().then(() => on && scheduleSync(local, 100));
    });
  },

  async pin(spaceId: string, msgKey: string, blobId: string | null, on: boolean) {
    return busy(() => route(on ? "pin" : "unpin", { space_id: spaceId, msg_key: msgKey, blob_id: blobId }), () => void pullShared());
  },

  async leavePreview(spaceId: string): Promise<Record<string, unknown> | null> {
    if (state.preview) return null;
    const r = await rpc("z8l_space_leave_preview", { p_space: spaceId });
    return r.ok && Array.isArray(r.data) ? ((r.data[0] as Record<string, unknown>) ?? null) : null;
  },

  async myContribution(spaceId: string): Promise<Record<string, unknown> | null> {
    if (state.preview) return null;
    const r = await rpc("z8l_my_contribution", { p_space: spaceId });
    return r.ok && Array.isArray(r.data) ? ((r.data[0] as Record<string, unknown>) ?? null) : null;
  },

  async leave(local: Space, newOwner: string | null) {
    const spaceId = local.shared?.spaceId;
    if (!spaceId) return { ok: false, error: "not shared" } as Result;
    return busy(() => route("leave", { space_id: spaceId, new_owner: newOwner }), () => {
      set({ modal: null });
      void pullShared();
    });
  },

  async loopIn(spaceId: string, target: string) {
    return busy(() => rpc("z8l_space_log_loop_in", { p_space: spaceId, p_target: target }), () => void pullShared());
  },

  /** Read one shared body (cached in the main process, sha-checked). */
  async loadBody(spaceId: string, blobId: string) {
    if (state.bodies[blobId] || state.preview) return;
    const api = desktopAPI();
    if (!api?.sharedBody) return;
    set((s) => ({ bodies: { ...s.bodies, [blobId]: { status: "loading" } } }));
    const r = await api.sharedBody(spaceId, blobId).catch((e: unknown) => ({ ok: false as const, error: String(e) }));
    const body: SharedBody = !r.ok
      ? { status: "error", error: r.error }
      : r.archived
        ? { status: "archived", reason: r.archived === "storage" ? "storage" : "ttl" }
        : r.body
          ? { status: "ok", text: r.body.text, html: r.body.html }
          : { status: "error", error: "empty" };
    set((s) => ({ bodies: { ...s.bodies, [blobId]: body } }));
  },

  async threadPlan(local: Space, threadId: string, subject: string): Promise<SharedThreadPlanWire | null> {
    const spaceId = local.shared?.spaceId;
    const api = desktopAPI();
    if (!spaceId || !api?.sharedThread) return null;
    return api.sharedThread(spaceId, threadId, subject).catch(() => null);
  },

  clearNotice() {
    set({ notice: null });
  },
};

/** UI preview only: seed fixtures; nothing reaches the main process. */
export function seedSharedPreview(seed: Partial<SharedState>) {
  set({ ...seed, preview: true, status: "ready" });
}
