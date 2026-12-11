/**
 * Collaborative Spaces, renderer side: turns the shared-spaces snapshot (rows readable through RLS) into what
 * the UI shows. Pure, so it is tested without Electron. Nothing here sends mail anywhere; sharing happens in
 * the main process (electron/sharedSpaces.ts) after its own per-message checks.
 */

export type Row = Record<string, unknown>;
export type SharedSpaceRows = {
  space: Row;
  me: Row | null;
  members: Row[];
  invites: Row[];
  messages: Row[];
  attachments: Row[];
  sources: Row[];
  pins: Row[];
  blobs: Row[];
  activity: Row[];
  overrides: Row[];
  labels: Row[];
};

export type SharedMember = {
  userId: string;
  email: string;
  name: string;
  role: "owner" | "member";
  /** Threads this member shares (from the stats RPC). */
  shares: number;
  isMe: boolean;
  /** A share still running on their Mac. Null when they are idle. */
  sync: { done: number; total: number; at: number } | null;
};

export type SharedInvite = {
  id: string;
  email: string;
  createdAt: number;
  expiresAt: number;
  /** Not on the owner's Google Workspace domain. */
  outside: boolean;
};

export type BodyState = { kind: "hot"; blobId: string } | { kind: "archived"; reason: "ttl" | "storage" } | { kind: "none" };

export type SharedMessage = {
  key: string;
  rootKey: string;
  subject: string;
  from: string;
  fromName: string;
  to: string[];
  cc: string[];
  sentAt: number;
  snippet: string;
  body: BodyState;
  attachments: { idx: number; filename: string; mime: string; size: number; blobId: string | null; archived: "ttl" | "storage" | null; skipped: string | null; pinned: boolean }[];
  /** User ids whose inbox holds this message. */
  sources: string[];
  pinned: boolean;
};

export type SharedThread = {
  rootKey: string;
  subject: string;
  messages: SharedMessage[];
  lastAt: number;
  /** Everyone whose inbox shares a message on this thread. */
  sources: string[];
  participants: string[];
  pinned: boolean;
  /** Every body on the thread is archived (the timeline still shows). */
  archived: "ttl" | "storage" | null;
  hasFiles: boolean;
};

export type SharedActivity = { id: number; at: number; kind: string; actor: string | null; target: string | null; n: number | null };

export type SharedExcluded = { key: string; keyType: "message" | "thread"; setBy: string; at: number; label: string | null; sender: string | null; sentAt: number | null };

export type SharedStorage = {
  spaceHot: number;
  spacePinned: number;
  files: number;
  pinnedFiles: number;
  bucket: number;
  budget: number;
  alert: number;
  evictTrigger: number;
  evictTarget: number;
  maxFile: number;
};

export type SharedView = {
  spaceId: string;
  name: string;
  orgDomain: string;
  rules: { domains: string[]; emails: string[]; exclusions: string[] };
  me: SharedMember | null;
  contribute: boolean;
  members: SharedMember[];
  invites: SharedInvite[];
  threads: SharedThread[];
  activity: SharedActivity[];
  excluded: SharedExcluded[];
  storage: SharedStorage | null;
  messageCount: number;
};

const s = (v: unknown) => (typeof v === "string" ? v : "");
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : 0);
const t = (v: unknown) => {
  const ms = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? ms : 0;
};
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const reasonOf = (v: unknown): "ttl" | "storage" => (v === "storage" ? "storage" : "ttl");

/** "tanner.pratt@x.com" → "Tanner Pratt" when no better name is known. */
export function nameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? email;
  const words = local.split(/[._-]+/).filter(Boolean);
  if (words.length === 0) return email;
  return words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
}

export function firstName(name: string): string {
  return name.split(/\s+/)[0] || name;
}

function memberSync(row: Row): { done: number; total: number; at: number } | null {
  const total = n(row.sync_total);
  const at = t(row.sync_at);
  if (total <= 0 || at <= 0) return null;
  return { done: Math.max(0, n(row.sync_done)), total, at };
}

export type ShareBeat = { name: string; isMe: boolean; done: number; total: number };
export type ShareProgress = { text: string; done: number; total: number; people: ShareBeat[] };

const SHARE_FRESH_MS = 90_000;

export function activeShare(
  member: { isMe: boolean; sync: SharedMember["sync"] },
  local: { done: number; total: number; at: number } | null | undefined,
  now: number,
): { done: number; total: number } | null {
  const beat = member.isMe && local && local.total > 0 ? local : member.sync;
  if (!beat || beat.total <= 0 || beat.done >= beat.total) return null;
  if (now - beat.at >= SHARE_FRESH_MS || beat.at - now >= SHARE_FRESH_MS) return null;
  return { done: beat.done, total: beat.total };
}

/** The line and bar for shares that are still running. My local beat wins over the server copy of me. */
export function shareProgress(
  members: SharedMember[],
  local: { done: number; total: number; at: number } | null | undefined,
  now: number,
): ShareProgress | null {
  const live: ShareBeat[] = [];
  let sawMe = false;
  for (const member of members) {
    if (member.isMe) sawMe = true;
    const beat = activeShare(member, local, now);
    if (!beat) continue;
    live.push({ name: member.name, isMe: member.isMe, done: beat.done, total: beat.total });
  }
  if (!sawMe && local && local.total > 0 && local.done < local.total && now - local.at < SHARE_FRESH_MS) {
    live.unshift({ name: "You", isMe: true, done: local.done, total: local.total });
  }
  if (live.length === 0) return null;
  const done = live.reduce((sum, beat) => sum + beat.done, 0);
  const total = live.reduce((sum, beat) => sum + beat.total, 0);
  if (live.length === 1) {
    const beat = live[0]!;
    const who = beat.isMe ? "Sharing your mail" : `${firstName(beat.name)} is sharing mail`;
    return { text: who, done: beat.done, total: beat.total, people: live };
  }
  return { text: `${live.length} people are sharing mail`, done, total, people: live };
}

/** Build the view of one shared Space. `names` maps lowercase email → display name from local people. */
export function sharedViewOf(rows: SharedSpaceRows, userId: string | null, names: ReadonlyMap<string, string> = new Map()): SharedView {
  const space = rows.space;
  const spaceId = s(space.id);
  const orgDomain = s(space.org_domain);
  const stats = Array.isArray(space.stats) ? (space.stats as Row[]) : [];
  const sharesBy = new Map(stats.map((r) => [s(r.user_id), n(r.threads)]));
  const nameOf = (email: string) => names.get(email.toLowerCase()) || nameFromEmail(email);
  const members: SharedMember[] = rows.members
    .filter((m) => m.status === "active")
    .map((m) => ({
      userId: s(m.user_id),
      email: s(m.email),
      name: nameOf(s(m.email)),
      role: (m.role === "owner" ? "owner" : "member") as SharedMember["role"],
      shares: sharesBy.get(s(m.user_id)) ?? 0,
      isMe: s(m.user_id) === userId,
      sync: memberSync(m),
    }))
    .sort((a, b) => Number(b.isMe) - Number(a.isMe) || Number(b.role === "owner") - Number(a.role === "owner") || b.shares - a.shares || a.email.localeCompare(b.email));
  const me = members.find((m) => m.isMe) ?? null;
  const invites: SharedInvite[] = rows.invites
    .filter((i) => i.status === "pending")
    .map((i) => ({ id: s(i.id), email: s(i.shown_email) || s(i.invited_email), createdAt: t(i.created_at), expiresAt: t(i.expires_at), outside: !s(i.invited_email).endsWith(`@${orgDomain}`) }))
    .sort((a, b) => b.createdAt - a.createdAt);

  const blobs = new Map(rows.blobs.map((b) => [s(b.id), b]));
  const pinnedWhole = new Set(rows.pins.filter((p) => !p.blob_id).map((p) => s(p.msg_key)));
  const pinnedFiles = new Set(rows.pins.filter((p) => p.blob_id).map((p) => `${s(p.msg_key)}:${s(p.blob_id)}`));
  const sourcesBy = new Map<string, string[]>();
  for (const src of rows.sources) {
    const k = s(src.msg_key);
    sourcesBy.set(k, [...(sourcesBy.get(k) ?? []), s(src.user_id)]);
  }
  const filesBy = new Map<string, Row[]>();
  for (const a of rows.attachments) {
    const k = s(a.msg_key);
    filesBy.set(k, [...(filesBy.get(k) ?? []), a]);
  }
  const bodyOf = (blobId: string): BodyState => {
    if (!blobId) return { kind: "none" };
    const b = blobs.get(blobId);
    if (!b) return { kind: "none" };
    if (b.tier === "archived") return { kind: "archived", reason: reasonOf(b.archived_reason) };
    return { kind: "hot", blobId };
  };

  const byRoot = new Map<string, SharedMessage[]>();
  for (const m of rows.messages) {
    const key = s(m.msg_key);
    const rootKey = s(m.root_key) || key;
    const msg: SharedMessage = {
      key,
      rootKey,
      subject: s(m.subject),
      from: s(m.from_addr).toLowerCase(),
      fromName: s(m.from_name) || nameOf(s(m.from_addr)),
      to: strs(m.to_addrs),
      cc: strs(m.cc_addrs),
      sentAt: t(m.sent_at),
      snippet: s(m.snippet),
      body: bodyOf(s(m.body_blob)),
      attachments: (filesBy.get(key) ?? [])
        .map((a) => {
          const blobId = s(a.blob_id) || null;
          const b = blobId ? blobs.get(blobId) : undefined;
          return {
            idx: n(a.idx),
            filename: s(a.filename),
            mime: s(a.mime),
            size: n(a.size),
            blobId,
            archived: b && b.tier === "archived" ? reasonOf(b.archived_reason) : null,
            skipped: s(a.skipped_reason) || null,
            pinned: pinnedWhole.has(key) || (blobId ? pinnedFiles.has(`${key}:${blobId}`) : false),
          };
        })
        .sort((a, b) => a.idx - b.idx),
      sources: sourcesBy.get(key) ?? [],
      pinned: pinnedWhole.has(key),
    };
    byRoot.set(rootKey, [...(byRoot.get(rootKey) ?? []), msg]);
  }
  const threads: SharedThread[] = [...byRoot.entries()].map(([rootKey, list]) => {
    const messages = list.sort((a, b) => a.sentAt - b.sentAt);
    const people = new Set<string>();
    for (const m of messages) for (const a of [m.from, ...m.to, ...m.cc]) if (a) people.add(a.toLowerCase());
    const bodies = messages.map((m) => m.body);
    const allArchived = bodies.length > 0 && bodies.every((b) => b.kind === "archived");
    return {
      rootKey,
      subject: messages.find((m) => m.subject)?.subject ?? "",
      messages,
      lastAt: messages[messages.length - 1]?.sentAt ?? 0,
      sources: [...new Set(messages.flatMap((m) => m.sources))],
      participants: [...people],
      pinned: messages.some((m) => m.pinned || m.attachments.some((a) => a.pinned)),
      archived: allArchived ? (bodies.some((b) => b.kind === "archived" && b.reason === "storage") ? "storage" : "ttl") : null,
      hasFiles: messages.some((m) => m.attachments.length > 0),
    };
  });
  threads.sort((a, b) => b.lastAt - a.lastAt);

  const labels = new Map(rows.labels.map((l) => [s(l.key), l]));
  const excluded: SharedExcluded[] = rows.overrides
    .filter((o) => o.mode === "excluded")
    .map((o) => {
      const l = labels.get(s(o.key));
      return {
        key: s(o.key),
        keyType: (o.key_type === "thread" ? "thread" : "message") as SharedExcluded["keyType"],
        setBy: s(o.set_by),
        at: t(o.set_at),
        label: l ? s(l.label) || null : null,
        sender: l ? s(l.sender) || null : null,
        sentAt: l && l.sent_at ? t(l.sent_at) : null,
      };
    })
    .sort((a, b) => b.at - a.at);

  const st = space.storage as Row | null | undefined;
  const storage: SharedStorage | null = st
    ? {
        spaceHot: n(st.space_bytes_hot),
        spacePinned: n(st.space_bytes_pinned),
        files: n(st.files),
        pinnedFiles: n(st.pinned_files),
        bucket: n(st.bucket_bytes),
        budget: n(st.budget_bytes) || 10_000_000_000,
        alert: n(st.alert_bytes),
        evictTrigger: n(st.evict_trigger_bytes) || 9_000_000_000,
        evictTarget: n(st.evict_target_bytes) || 8_000_000_000,
        maxFile: n(st.max_file_bytes) || 52_428_800,
      }
    : null;
  const rules = (space.rules ?? {}) as Row;
  return {
    spaceId,
    name: s(space.name),
    orgDomain,
    rules: { domains: strs(rules.domains), emails: strs(rules.emails), exclusions: strs(rules.exclusions) },
    me,
    contribute: rows.me ? rows.me.contribute !== false : true,
    members,
    invites,
    threads,
    activity: rows.activity
      .map((a) => ({ id: n(a.id), at: t(a.at), kind: s(a.kind), actor: s(a.actor) || null, target: s(a.target) || null, n: a.n == null ? null : n(a.n) }))
      .sort((a, b) => b.at - a.at),
    excluded,
    storage,
    messageCount: rows.messages.length,
  };
}

export type ThreadFilter = "everyone" | "mine" | "teammates";

/** One row in a shared Space's thread list: my local thread (maybe also shared by others) or a teammate-only one. */
export type MergedItem<C> =
  | { kind: "local"; id: string; conversation: C; lastAt: number; shared: SharedThread | null; via: string[] }
  | { kind: "shared"; id: string; thread: SharedThread; lastAt: number; via: string[] };

/**
 * Merge my matched local threads with the shared ones. A shared thread whose root key matches one of my
 * threads folds into it (I open my own copy, with reply). `via` is everyone else whose inbox shares it.
 */
export function mergeThreads<C extends { id: string; lastAt: number }>(
  local: C[],
  view: SharedView,
  roots: Readonly<Record<string, string>>,
  filter: ThreadFilter,
  excludedThreads: ReadonlySet<string> = new Set(),
): MergedItem<C>[] {
  const me = view.me?.userId ?? "";
  const byRoot = new Map(view.threads.map((th) => [th.rootKey, th]));
  const used = new Set<string>();
  const out: MergedItem<C>[] = [];
  for (const c of local) {
    if (excludedThreads.has(c.id)) continue;
    const root = roots[c.id];
    const shared = root ? (byRoot.get(root) ?? null) : null;
    if (shared) used.add(shared.rootKey);
    if (filter === "teammates") continue;
    out.push({ kind: "local", id: c.id, conversation: c, lastAt: Math.max(c.lastAt, shared?.lastAt ?? 0), shared, via: shared ? shared.sources.filter((u) => u !== me) : [] });
  }
  if (filter !== "mine") {
    for (const th of view.threads) {
      if (used.has(th.rootKey)) continue;
      if (th.sources.length > 0 && th.sources.every((u) => u === me)) continue; // mine, but not matched locally right now
      out.push({ kind: "shared", id: `shared:${th.rootKey}`, thread: th, lastAt: th.lastAt, via: th.sources.filter((u) => u !== me) });
    }
  }
  if (filter === "teammates") {
    for (const c of local) {
      const root = roots[c.id];
      const shared = root ? byRoot.get(root) : undefined;
      if (shared && shared.sources.some((u) => u !== me) && !excludedThreads.has(c.id)) {
        out.push({ kind: "local", id: c.id, conversation: c, lastAt: Math.max(c.lastAt, shared.lastAt), shared, via: shared.sources.filter((u) => u !== me) });
      }
    }
  }
  return out.sort((a, b) => b.lastAt - a.lastAt);
}

/** Integer percents that add to 100. The denominator is the sum of the counts, so a thread in two inboxes counts in both. */
export function sharePercents(counts: readonly number[]): number[] {
  const sum = counts.reduce((n, c) => n + Math.max(0, c), 0);
  if (sum <= 0) return counts.map(() => 0);
  const exact = counts.map((c) => (Math.max(0, c) / sum) * 100);
  const out = exact.map((n) => Math.floor(n));
  let left = 100 - out.reduce((n, c) => n + c, 0);
  const order = exact
    .map((n, i) => ({ i, frac: n - Math.floor(n) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const row of order) {
    if (left <= 0) break;
    if ((counts[row.i] ?? 0) <= 0) continue;
    out[row.i] = (out[row.i] ?? 0) + 1;
    left -= 1;
  }
  return out;
}

/** One count for the thread list. A thread in two inboxes counts once in `total` and once for each person. */
export function countMergedThreads<C extends { id: string; lastAt: number }>(
  items: readonly MergedItem<C>[],
  me: string | null,
): { total: number; byUser: Map<string, number> } {
  const byUser = new Map<string, number>();
  for (const item of items) {
    const owners = item.kind === "local"
      ? threadOwnerIds(item.shared?.sources, me, true)
      : threadOwnerIds(item.thread.sources, me, false);
    for (const id of new Set(owners)) byUser.set(id, (byUser.get(id) ?? 0) + 1);
  }
  return { total: items.length, byUser };
}

/** People who have this thread. A local row counts me even before my upload lands. */
export function threadOwnerIds(sources: readonly string[] | undefined, me: string | null, local: boolean): string[] {
  const rest = (sources ?? []).filter((id) => id !== me);
  if (local && me) return [me, ...rest];
  return [...(sources ?? [])];
}

/** "Tanner Pratt's inbox" for the read-only footer: the first teammate whose inbox holds the thread. */
export function viaLabel(via: string[], members: SharedMember[]): string {
  const names = via.map((u) => members.find((m) => m.userId === u)?.name).filter((x): x is string => !!x);
  if (names.length === 0) return "a teammate";
  if (names.length === 1) return names[0]!;
  return `${names[0]} +${names.length - 1}`;
}

/** Bucket use for the storage meter (CS6, CS6d). */
export function storageLevel(st: SharedStorage | null): "ok" | "near" | "evicting" {
  if (!st) return "ok";
  if (st.bucket >= st.evictTrigger) return "evicting";
  if (st.alert > 0 && st.bucket >= st.alert) return "near";
  return "ok";
}

/** Activity line text (CS6 rail). Never shows a subject: the feed only has counts. */
export function activityText(a: SharedActivity, members: SharedMember[], invites: SharedInvite[], nameByUser: ReadonlyMap<string, string>): string {
  const who = (u: string | null) => (u ? (members.find((m) => m.userId === u)?.name ?? nameByUser.get(u) ?? "Someone") : "z8l");
  const first = (u: string | null) => firstName(who(u));
  const count = a.n ?? 1;
  switch (a.kind) {
    case "invite":
      return `${first(a.actor)} invited ${count === 1 && invites[0] ? nameFromEmail(invites[0].email) : `${count} ${count === 1 ? "person" : "people"}`}`;
    case "invite_revoked":
      return `${first(a.actor)} revoked an invite`;
    case "join":
      return `${first(a.actor)} joined`;
    case "leave":
      return `${first(a.actor)} left`;
    case "removed":
      return `${first(a.actor)} removed ${who(a.target)}`;
    case "exclude":
      return `${first(a.actor)} excluded ${count} ${count === 1 ? "email" : "emails"}`;
    case "restore":
      return `${first(a.actor)} restored ${count} ${count === 1 ? "email" : "emails"}`;
    case "manual_add":
      return `${first(a.actor)} shared ${count} ${count === 1 ? "message" : "messages"}`;
    case "pin":
      return `${first(a.actor)} pinned ${count} ${count === 1 ? "item" : "items"}`;
    case "unpin":
      return `${first(a.actor)} unpinned ${count} ${count === 1 ? "item" : "items"}`;
    case "archived":
      return `${count} ${count === 1 ? "file" : "files"} archived (90 days)`;
    case "evicted":
      return `${count} ${count === 1 ? "file" : "files"} removed to stay under the cap`;
    case "owner_changed":
      return `${who(a.target)} is now the owner`;
    case "contribute_on":
      return `${first(a.actor)} turned sharing on`;
    case "contribute_off":
      return `${first(a.actor)} paused sharing`;
    case "rules_changed":
      return `${first(a.actor)} changed the rules`;
    case "loop_in_ask":
      return `${first(a.actor)} asked ${first(a.target)} to loop them in`;
    default:
      return a.kind;
  }
}

/** Org domain for a Space owner's Workspace, or null for consumer Gmail (Collaborative Spaces need Workspace). */
export function workspaceDomain(hd: string | null | undefined): string | null {
  return typeof hd === "string" && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(hd) ? hd.toLowerCase() : null;
}


/** Storage the way Figma CS6/CS6d writes it: decimal units, "2.4 GB", "840 MB". */
export function storageBytes(n: number): string {
  const trim = (v: number) => (Math.round(v * 10) / 10).toString();
  if (n >= 1e9) return `${trim(n / 1e9)} GB`;
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`;
  return `${n} B`;
}
