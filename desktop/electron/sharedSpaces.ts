import type { SharedSpacesDb, RowKind } from "./sharedSpacesDb.js";
import type { Message } from "./types.js";
import {
  commitRow,
  MAX_FILE_BYTES,
  msgKeyFor,
  packBody,
  sanitizeRules,
  sha256Hex,
  shareRefusal,
  sharedBodyOf,
  unpackBody,
  type Refusal,
  type ShareContext,
  type ThreadFace,
} from "./sharedSpacesLogic.js";

/**
 * Collaborative Spaces engine in the main process. Reads go to PostgREST as the signed-in user (RLS);
 * bytes go to R2 only through spaces-share's presigned URLs. The renderer decides which threads match a
 * Space (the same matcher solo Spaces use); this decides, per message, what may leave the Mac.
 */

type CloudResult<T> = ({ ok: true } & T) | { ok: false; error: string; offline?: boolean; unconfigured?: boolean };

export type SharedCloud = {
  json(path: string, init?: RequestInit): Promise<CloudResult<{ data: unknown; userId: string; hd: string | null | undefined }>>;
  share(route: string, body: unknown): Promise<CloudResult<{ data: unknown }>>;
};

export type SharedSpacesDeps = {
  cloud: SharedCloud;
  db: SharedSpacesDb;
  readThread(threadId: string): Message[];
  /** Load the words and HTML for these threads. Inline images stay behind. */
  hydrate(threadIds: string[]): Promise<void>;
  /** Ask the mailbox to leave Gmail free for this share pass. */
  holdGmail?(): void;
  /** Drop the hold when this pass is finished, so header backfill can use Gmail. */
  releaseGmail?(): void;
  attachmentBytes(gmailMessageID: string, gmailAttachmentID: string, maxBytes: number): Promise<Uint8Array | null>;
  ownAddresses(): string[];
  /** PUT to a presigned URL with exactly the signed headers. */
  upload(url: string, headers: Record<string, string>, bytes: Uint8Array): Promise<boolean>;
  download(url: string): Promise<Uint8Array | null>;
  nowMs(): number;
  log?(message: string): void;
  /** Local progress for the Space on screen. `total` 0 means the share finished. */
  onShareProgress?(spaceId: string, done: number, total: number): void;
};

type Row = Record<string, unknown>;

export type SharedSpaceSnapshot = {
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

export type SharedSnapshot = {
  userId: string | null;
  hd: string | null | undefined;
  spaces: SharedSpaceSnapshot[];
  /** Pending invites to me, with the preview (name, inviter, rules, member count). */
  invites: Row[];
};

export type SyncReport = {
  committed: number;
  have: number;
  refused: Partial<Record<Refusal | string, number>>;
  unshared: number;
  /** threadId → root key, so the renderer can line my local threads up with the shared ones. */
  roots: Record<string, string>;
  /** My local threads someone excluded from this Space (the renderer hides them). */
  excluded: string[];
  error?: string;
  /** Shareable mail is still on this Mac. The renderer starts another pass. */
  again?: boolean;
};

/** What Add to Space would share from one thread (CS5b): every message with its key and any hard refusal. */
export type ThreadPlan = {
  rootKey: string;
  messages: { key: string; from: string; fromName: string; sentAt: string; snippet: string; refusal: Refusal | null }[];
};

/** RPCs the renderer may call as the user (RLS and the RPCs' own checks apply). */
export const SHARED_RPCS = new Set([
  "z8l_org_roster",
  "z8l_space_create",
  "z8l_space_set_rules",
  "z8l_space_invite",
  "z8l_space_invite_all",
  "z8l_space_invite_preview",
  "z8l_space_accept_invite",
  "z8l_space_decline_invite",
  "z8l_space_invite_resend",
  "z8l_space_invite_revoke",
  "z8l_space_stats",
  "z8l_space_storage",
  "z8l_my_contribution",
  "z8l_space_leave_preview",
  "z8l_space_remove_member",
  "z8l_space_log_loop_in",
  "z8l_space_sync_progress",
]);
export const SHARED_ROUTES = new Set(["exclude", "restore", "manual-add", "contribute", "pin", "unpin", "leave", "unshare"]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BATCH = 25;
/** Files on one message download together. The row is saved after this message's files, not the whole batch. */
const FILE_PARALLEL = 3;
/** These refusals are tried again. They stay in the progress total until they finish. */
const RETRY_REASON = new Set(["not_loaded", "upload_failed", "window", "budget"]);

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await fn(items[index]!);
    }
  }));
  return out;
}
const PAGE = 1000;
const INVITES = "_invites";

const asRows = (v: unknown): Row[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Row[]) : []);
const firstRow = (v: unknown): Row | undefined => (Array.isArray(v) ? asRows(v)[0] : v && typeof v === "object" ? (v as Row) : undefined);
const s = (v: unknown) => (typeof v === "string" ? v : "");
const inList = (ids: string[]) => `(${ids.map((id) => `"${id}"`).join(",")})`;

export class SharedSpaces {
  private userId: string | null = null;
  private hd: string | null | undefined = undefined;
  private syncing = new Map<string, Promise<SyncReport>>();

  constructor(private readonly deps: SharedSpacesDeps) {}

  private async get(path: string): Promise<Row[]> {
    const r = await this.deps.cloud.json(path);
    if (!r.ok) throw new Error(r.error);
    if (r.userId) this.userId = r.userId;
    if (r.hd !== undefined) this.hd = r.hd;
    return asRows(r.data);
  }

  async rpc(name: string, args: unknown): Promise<CloudResult<{ data: unknown }>> {
    if (!SHARED_RPCS.has(name)) return { ok: false, error: "unknown action" };
    const r = await this.deps.cloud.json(`rpc/${name}`, { method: "POST", body: JSON.stringify(args && typeof args === "object" ? args : {}) });
    if (!r.ok) return r;
    if (r.userId) this.userId = r.userId;
    return { ok: true, data: r.data };
  }

  async route(route: string, body: unknown): Promise<CloudResult<{ data: unknown }>> {
    if (!SHARED_ROUTES.has(route)) return { ok: false, error: "unknown action" };
    const r = await this.deps.cloud.share(route, body);
    if (r.ok && route === "leave") {
      const id = s((body as Row | null)?.space_id);
      if (UUID.test(id)) this.deps.db.dropSpace(id);
    }
    return r;
  }

  snapshot(): SharedSnapshot {
    const db = this.deps.db;
    const spaces: SharedSpaceSnapshot[] = [];
    for (const id of db.spaceIds()) {
      if (id === INVITES) continue;
      const rows = (k: RowKind) => db.rows(id, k) as Row[];
      const members = rows("member");
      spaces.push({
        space: rows("space")[0] ?? { id },
        me: members.find((m) => m.user_id === this.userId) ?? null,
        members,
        invites: rows("invite"),
        messages: rows("message"),
        attachments: rows("attachment"),
        sources: rows("source"),
        pins: rows("pin"),
        blobs: rows("blob"),
        activity: rows("activity"),
        overrides: rows("override"),
        labels: rows("label"),
      });
    }
    return { userId: this.userId, hd: this.hd, spaces, invites: db.rows(INVITES, "invite") as Row[] };
  }

  /** Pull everything this user can see. Spaces I left or lost are removed from this Mac. */
  async pull(): Promise<CloudResult<{ snapshot: SharedSnapshot }>> {
    try {
      const db = this.deps.db;
      const memberships = await this.get("shared_space_members?select=*");
      const me = this.userId;
      const active = memberships.filter((m) => m.user_id === me && m.status === "active").map((m) => s(m.space_id)).filter((id) => UUID.test(id));
      for (const id of db.spaceIds()) if (id !== INVITES && !active.includes(id)) db.dropSpace(id);
      const invites = await this.get("shared_space_invites?select=*&order=created_at.desc");
      // Pending invites to me for Spaces I am not in yet, with their preview.
      const mine: { id: string; row: Row }[] = [];
      for (const inv of invites) {
        if (inv.status !== "pending" || active.includes(s(inv.space_id))) continue;
        const p = await this.rpc("z8l_space_invite_preview", { p_invite: inv.id });
        const preview = p.ok ? firstRow(p.data) : undefined;
        // Flatten the preview onto the row. The card and the join dialog read name and rules there;
        // a nested-only copy leaves the scrim up with no dialog.
        if (preview) mine.push({ id: s(inv.id), row: { ...inv, ...preview, status: inv.status, preview } });
      }
      db.replace(INVITES, "invite", mine);
      if (mine.length) db.put(INVITES, "space", [{ id: INVITES, row: { id: INVITES } }]);
      if (active.length === 0) return { ok: true, snapshot: this.snapshot() };
      const spaces = await this.get(`shared_spaces?select=*&id=in.${inList(active)}`);
      for (const space of spaces) {
        const id = s(space.id);
        const [stats, storage] = await Promise.all([this.rpc("z8l_space_stats", { p_space: id }), this.rpc("z8l_space_storage", { p_space: id })]);
        db.replace(id, "space", [{ id, row: { ...space, stats: stats.ok ? stats.data : null, storage: storage.ok ? asRows(storage.data)[0] ?? null : null } }]);
        db.replace(id, "member", memberships.filter((m) => m.space_id === id).map((m) => ({ id: s(m.user_id), row: m })));
        db.replace(id, "invite", invites.filter((i) => i.space_id === id).map((i) => ({ id: s(i.id), row: i })));
        await this.pullSpace(id);
      }
      return { ok: true, snapshot: this.snapshot() };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  private async pullSpace(id: string): Promise<void> {
    const db = this.deps.db;
    // Messages and blobs by server_updated_at cursor; tombstones remove rows; small lists are replaced.
    for (const [kind, table, keyOf] of [
      ["message", "shared_messages", (r: Row) => s(r.msg_key)],
      ["blob", "blobs", (r: Row) => s(r.id)],
    ] as const) {
      let cursor = db.cursor(id, kind) ?? "1970-01-01T00:00:00Z";
      for (;;) {
        const page = await this.get(`${table}?select=*&space_id=eq.${id}&server_updated_at=gt.${encodeURIComponent(cursor)}&order=server_updated_at.asc&limit=${PAGE}`);
        db.put(id, kind, page.map((r) => ({ id: keyOf(r), row: r })));
        if (kind === "message" && page.length) {
          const keys = page.map((r) => s(r.msg_key));
          for (let i = 0; i < keys.length; i += 100) {
            const chunk = keys.slice(i, i + 100);
            const atts = await this.get(`shared_attachments?select=*&space_id=eq.${id}&msg_key=in.${inList(chunk)}`);
            db.put(id, "attachment", atts.map((a) => ({ id: `${s(a.msg_key)}:${String(a.idx)}`, row: a })));
          }
        }
        if (page.length) cursor = s(page[page.length - 1].server_updated_at) || cursor;
        db.setCursor(id, kind, cursor);
        if (page.length < PAGE) break;
      }
    }
    const tombCursor = db.cursor(id, "tombstone") ?? "1970-01-01T00:00:00Z";
    const tombs = await this.get(`shared_tombstones?select=*&space_id=eq.${id}&deleted_at=gt.${encodeURIComponent(tombCursor)}&order=deleted_at.asc&limit=5000`);
    if (tombs.length) {
      // A tombstone older than the row's own update means the message came back (restore + re-share).
      const live = new Map((db.rows(id, "message") as Row[]).map((m) => [s(m.msg_key), s(m.server_updated_at)]));
      const gone = tombs.filter((t) => (live.get(s(t.msg_key)) ?? "") <= s(t.deleted_at)).map((t) => s(t.msg_key));
      db.remove(id, "message", gone);
      const attIds = (db.rows(id, "attachment") as Row[]).filter((a) => gone.includes(s(a.msg_key))).map((a) => `${s(a.msg_key)}:${String(a.idx)}`);
      db.remove(id, "attachment", attIds);
      db.setCursor(id, "tombstone", s(tombs[tombs.length - 1].deleted_at));
    }
    const replaceAll = async (kind: RowKind, path: string, keyOf: (r: Row) => string) => {
      const rows = await this.get(path);
      db.replace(id, kind, rows.map((r) => ({ id: keyOf(r), row: r })));
    };
    await replaceAll("source", `message_sources?select=*&space_id=eq.${id}`, (r) => `${s(r.msg_key)}:${s(r.user_id)}`);
    await replaceAll("pin", `shared_pins?select=*&space_id=eq.${id}`, (r) => s(r.id));
    await replaceAll("override", `shared_overrides?select=*&space_id=eq.${id}`, (r) => `${s(r.key_type)}:${s(r.key)}:${s(r.mode)}:${s(r.set_by)}`);
    await replaceAll("label", `shared_override_labels?select=*&space_id=eq.${id}`, (r) => s(r.key));
    await replaceAll("activity", `space_activity?select=*&space_id=eq.${id}&order=id.desc&limit=50`, (r) => String(r.id).padStart(12, "0"));
  }

  /** Share what this member may share from these threads (every thread the Space matches right now). */
  sync(spaceId: string, threads: ThreadFace[]): Promise<SyncReport> {
    const running = this.syncing.get(spaceId);
    if (running) return running;
    const work = this.syncOnce(spaceId, threads).finally(() => this.syncing.delete(spaceId));
    this.syncing.set(spaceId, work);
    return work;
  }

  /** CS5b: the messages Add to Space would share from one thread, with hard refusals already applied. */
  threadPlan(spaceId: string, threadId: string, subject: string): ThreadPlan | null {
    const setup = this.context(spaceId);
    if (!setup) return null;
    const messages = this.deps.readThread(threadId);
    if (messages.length === 0) return null;
    const sorted = [...messages].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
    const keys = sorted.map((m) => msgKeyFor(m, subject));
    // Treat every message as hand-picked so only the hard refusals (draft, bcc, internal…) show.
    const ctx: ShareContext = { ...setup.ctx, manualKeys: new Set(keys) };
    const face: ThreadFace = { threadId, subject, reason: "manual" };
    return {
      rootKey: keys[0],
      messages: sorted.map((m, i) => ({
        key: keys[i],
        from: m.from.toLowerCase(),
        fromName: m.fromName || m.from,
        sentAt: m.sentAt,
        snippet: m.body.replace(/\s+/g, " ").trim().slice(0, 160),
        refusal: shareRefusal(m, face, keys[i], ctx),
      })),
    };
  }

  private context(spaceId: string): { ctx: ShareContext; contribute: boolean } | null {
    const db = this.deps.db;
    const space = (db.rows(spaceId, "space") as Row[])[0];
    const me = (db.rows(spaceId, "member") as Row[]).find((m) => m.user_id === this.userId);
    if (!space || !me || me.status !== "active") return null;
    const overrides = db.rows(spaceId, "override") as Row[];
    const excludedKeys = new Set(overrides.filter((o) => o.mode === "excluded").map((o) => s(o.key)));
    const manualKeys = new Set(overrides.filter((o) => o.mode === "manual_add" && o.set_by === this.userId).map((o) => s(o.key)));
    return {
      contribute: me.contribute !== false,
      ctx: { rules: sanitizeRules(space.rules), orgDomain: s(space.org_domain), ownAddresses: this.deps.ownAddresses(), nowMs: this.deps.nowMs(), manualKeys, excludedKeys },
    };
  }

  private async syncOnce(spaceId: string, threads: ThreadFace[]): Promise<SyncReport> {
    const report: SyncReport = { committed: 0, have: 0, refused: {}, unshared: 0, roots: {}, excluded: [] };
    const bump = (reason: string) => (report.refused[reason] = (report.refused[reason] ?? 0) + 1);
    const setup = this.context(spaceId);
    if (!setup) return { ...report, error: "not a member" };
    const { ctx, contribute } = setup;
    const db = this.deps.db;
    type Candidate = { message: Message; face: ThreadFace; key: string; rootKey: string; reason: "rule" | "manual" };
    const candidates: Candidate[] = [];
    const stateRows: { msgKey: string; threadId: string; status: string; reason: string | null; updatedAt: number }[] = [];
    const faces = threads.slice(0, 2000);
    let announced = false;
    const counted = new Set<string>();
    const settled = new Set<string>();
    const note = () => {
      if (!contribute || counted.size === 0) return;
      announced = true;
      this.beat(spaceId, settled.size, counted.size);
    };
    const waiting: string[] = [];
    const take = (face: ThreadFace, wait: boolean) => {
      const messages = this.deps.readThread(face.threadId);
      if (messages.length === 0) return;
      const subjectOf = face.subject ?? "";
      const keys = messages.map((m) => msgKeyFor(m, subjectOf));
      const known = db.shareState(spaceId, keys);
      const rootKey = msgKeyFor([...messages].sort((a, b) => a.sentAt.localeCompare(b.sentAt))[0], subjectOf);
      report.roots[face.threadId] = rootKey;
      if (ctx.excludedKeys.has(rootKey) || keys.some((k) => ctx.excludedKeys.has(k))) report.excluded.push(face.threadId);
      if (!contribute) return;
      const pending = messages.filter((_m, i) => known.get(keys[i])?.status !== "committed");
      if (pending.length === 0) {
        for (const key of keys) {
          counted.add(key);
          settled.add(key);
        }
        return;
      }
      let needsBody = false;
      for (const message of messages) {
        const key = msgKeyFor(message, subjectOf);
        counted.add(key);
        const prior = known.get(key);
        const retryPrior = prior?.status === "refused" && RETRY_REASON.has(prior.reason ?? "");
        if (prior?.status === "committed" || (prior?.status === "refused" && !retryPrior)) {
          settled.add(key);
          continue;
        }
        settled.delete(key);
        let refusal = ctx.excludedKeys.has(rootKey) ? ("excluded" as Refusal) : shareRefusal(message, face, key, ctx);
        if (!refusal && message.isPartial && !message.isDraft) {
          if (wait) {
            needsBody = true;
            continue;
          }
          refusal = "not_loaded";
        }
        if (refusal) {
          bump(refusal);
          stateRows.push({ msgKey: key, threadId: face.threadId, status: "refused", reason: refusal, updatedAt: ctx.nowMs });
          if (!RETRY_REASON.has(refusal)) settled.add(key);
          continue;
        }
        candidates.push({ message, face, key, rootKey, reason: ctx.manualKeys.has(key) ? "manual" : "rule" });
      }
      if (needsBody) waiting.push(face.threadId);
    };
    for (const face of faces) take(face, true);
    note();
    db.setShareState(spaceId, stateRows);
    if (!contribute) return report;
    const ready = candidates.splice(0, candidates.length);
    let held = false;
    try {
      // A thread that no longer matches takes my copies with it (another member's copy keeps the message).
      const keep = new Set(threads.map((t) => t.threadId));
      const leaving = db.committedKeysOutside(spaceId, keep);
      for (let i = 0; i < leaving.length; i += 500) {
        const chunk = leaving.slice(i, i + 500);
        const r = await this.deps.cloud.share("unshare", { space_id: spaceId, msg_keys: chunk });
        if (r.ok) {
          db.forgetShareState(spaceId, chunk);
          report.unshared += chunk.length;
        }
      }
      const settle = (key: string) => {
        settled.add(key);
        note();
      };
      await this.uploadCandidates(spaceId, ready, report, bump, settle);
      const queued = [...new Set(waiting)];
      if (queued.length > 0) {
        this.deps.holdGmail?.();
        held = true;
      }
      let ahead: Promise<void> | null = queued.length > 0 ? this.deps.hydrate([queued[0]!]).catch(() => undefined) : null;
      for (let i = 0; i < queued.length && !report.error; i++) {
        await ahead;
        const next = queued[i + 1];
        ahead = next ? this.deps.hydrate([next]).catch(() => undefined) : null;
        const face = faces.find((item) => item.threadId === queued[i]);
        if (face) take(face, false);
        note();
        db.setShareState(spaceId, stateRows);
        const fresh = candidates.splice(0, candidates.length);
        await this.uploadCandidates(spaceId, fresh, report, bump, settle, 1);
      }
    } finally {
      if (held) this.deps.releaseGmail?.();
      const retryable = [...RETRY_REASON].reduce((sum, reason) => sum + (report.refused[reason] ?? 0), 0);
      report.again = Boolean(report.error) || retryable > 0;
      if (announced && !report.again) this.beat(spaceId, 0, 0);
    }
    return report;
  }

  private async uploadCandidates(
    spaceId: string,
    candidates: { message: Message; face: ThreadFace; key: string; rootKey: string; reason: "rule" | "manual" }[],
    report: SyncReport,
    bump: (reason: string) => void,
    onSettled: (key: string) => void,
    batchSize = BATCH,
  ): Promise<void> {
    for (let i = 0; i < candidates.length; i += batchSize) {
      const batch = candidates.slice(i, i + batchSize);
      try {
        await this.shareBatch(spaceId, batch, report, bump, onSettled);
      } catch (error) {
        report.error = error instanceof Error ? error.message : String(error);
        break;
      }
      if (report.error) break;
    }
  }

  private liveShare = new Map<string, { done: number; total: number }>();
  private sharePulse: ReturnType<typeof setInterval> | null = null;
  private lastShareSig = new Map<string, string>();

  /** Tell this Mac and the other members how far this share has got. A miss does not stop the share. */
  private beat(spaceId: string, done: number, total: number) {
    const sig = `${done}:${total}`;
    if (total > 0 && this.lastShareSig.get(spaceId) === sig) return;
    if (total > 0) this.lastShareSig.set(spaceId, sig);
    else this.lastShareSig.delete(spaceId);
    if (total > 0) this.liveShare.set(spaceId, { done, total });
    else this.liveShare.delete(spaceId);
    this.publishShare(spaceId, done, total);
    if (this.liveShare.size > 0 && !this.sharePulse) {
      this.sharePulse = setInterval(() => {
        for (const [id, beat] of this.liveShare) this.publishShare(id, beat.done, beat.total);
      }, 20_000);
      this.sharePulse.unref?.();
    }
    if (this.liveShare.size === 0 && this.sharePulse) {
      clearInterval(this.sharePulse);
      this.sharePulse = null;
    }
  }

  private lastShareRpc = 0;

  private publishShare(spaceId: string, done: number, total: number) {
    try {
      this.deps.onShareProgress?.(spaceId, done, total);
    } catch {
      /* the bar is optional */
    }
    const now = Date.now();
    if (total > 0 && now - this.lastShareRpc < 400) return;
    this.lastShareRpc = now;
    void this.rpc("z8l_space_sync_progress", { p_space: spaceId, p_done: done, p_total: total }).catch(() => undefined);
  }

  private async shareBatch(
    spaceId: string,
    batch: { message: Message; face: ThreadFace; key: string; rootKey: string; reason: "rule" | "manual" }[],
    report: SyncReport,
    bump: (reason: string) => void,
    onSettled?: (key: string) => void,
  ): Promise<void> {
    const db = this.deps.db;
    const now = this.deps.nowMs();
    // Already in the Space (someone else shared it): commit only adds me as a source, no bytes move.
    const existing = new Set((await this.get(`shared_messages?select=msg_key&space_id=eq.${spaceId}&msg_key=in.${inList(batch.map((b) => b.key))}`)).map((r) => s(r.msg_key)));
    type Prepared = { c: (typeof batch)[number]; body?: { bytes: Uint8Array; sha256: string }; files: { idx: number; filename: string; mime: string; size: number; bytes?: Uint8Array; sha256: string }[] };
    const prepared: Prepared[] = [];
    for (const c of batch) {
      if (existing.has(c.key)) {
        prepared.push({ c, files: [] });
        continue;
      }
      const body = packBody(sharedBodyOf(c.message));
      const listed = c.message.attachments.slice(0, 100).map((att, idx) => ({ att, idx })).filter(({ att }) => !(att.dataURL && !att.gmailAttachmentID));
      const files = await mapLimit(listed, FILE_PARALLEL, async ({ att, idx }) => {
        const size = att.byteCount;
        const mime = att.mimeType ?? "application/octet-stream";
        if (!att.gmailAttachmentID || size > MAX_FILE_BYTES) return { idx, filename: att.filename, mime, size, sha256: "0".repeat(64) };
        const bytes = await this.deps.attachmentBytes(att.gmailMessageID ?? c.message.gmailMessageID ?? "", att.gmailAttachmentID, MAX_FILE_BYTES);
        if (!bytes) return { idx, filename: att.filename, mime, size: Math.max(size, 1), sha256: "0".repeat(64) };
        return { idx, filename: att.filename, mime, size: bytes.length, bytes, sha256: sha256Hex(bytes) };
      });
      prepared.push({ c, body, files });
    }
    const items = prepared.map((p) => ({
      msg_key: p.c.key,
      root_key: p.c.rootKey,
      in_reply_to_key: commitRow(p.c.message, p.c.face, p.c.key, p.c.rootKey, p.c.reason).in_reply_to_key,
      reason: p.c.reason,
      ...(p.body ? { body: { sha256: p.body.sha256, size: p.body.bytes.length, enc: "gzip" } } : {}),
      attachments: p.files.filter((f) => f.bytes || f.size > MAX_FILE_BYTES).map((f) => ({ idx: f.idx, sha256: f.sha256, plain_sha256: f.sha256, size: f.size, mime: f.mime, enc: "none" })),
    }));
    const planned = await this.deps.cloud.share("plan", { space_id: spaceId, items });
    if (!planned.ok) throw new Error(planned.error);
    const plan = asRows((planned.data as Row | null)?.items);
    const rows: Row[] = [];
    const states: { msgKey: string; threadId: string; status: string; reason: string | null; updatedAt: number }[] = [];
    for (const p of prepared) {
      const slot = plan.find((r) => r.msg_key === p.c.key);
      const base = commitRow(p.c.message, p.c.face, p.c.key, p.c.rootKey, p.c.reason);
      if (!slot || slot.status === "refused") {
        const reason = s(slot?.reason) || "error";
        bump(reason);
        states.push({ msgKey: p.c.key, threadId: p.c.face.threadId, status: "refused", reason, updatedAt: now });
        if (!RETRY_REASON.has(reason)) onSettled?.(p.c.key);
        continue;
      }
      if (slot.status === "have") {
        rows.push({ ...base, attachments: [] });
        continue;
      }
      let bodyBlob: string | null = null;
      const b = slot.body as Row | undefined;
      if (b) {
        if (b.have !== true) {
          const put = b.put as { url: string; headers: Record<string, string> } | undefined;
          if (!put || !p.body || !(await this.deps.upload(put.url, put.headers, p.body.bytes))) {
            bump("upload_failed");
            continue;
          }
        }
        bodyBlob = s(b.blob_id);
      }
      const atts: Row[] = [];
      const planAtts = asRows(slot.attachments);
      for (const f of p.files) {
        const a = planAtts.find((x) => Number(x.idx) === f.idx);
        let blobId: string | null = null;
        let skipped: string | null = a ? s(a.skipped) || null : f.size > MAX_FILE_BYTES ? "too_large" : "error";
        if (a && !skipped) {
          if (a.have === true) blobId = s(a.blob_id);
          else {
            const put = a.put as { url: string; headers: Record<string, string> } | undefined;
            if (put && f.bytes && (await this.deps.upload(put.url, put.headers, f.bytes))) blobId = s(a.blob_id);
            else skipped = "error";
          }
        }
        atts.push({ idx: f.idx, filename: f.filename, mime: f.mime, size: f.size, blob_id: blobId, skipped_reason: blobId ? null : skipped });
      }
      rows.push({ ...base, body_blob: bodyBlob, attachments: atts });
    }
    if (rows.length) {
      const committed = await this.deps.cloud.share("commit", { space_id: spaceId, rows });
      if (!committed.ok) throw new Error(committed.error);
      for (const r of asRows((committed.data as Row | null)?.rows)) {
        const c = batch.find((x) => x.key === r.msg_key);
        if (!c) continue;
        if (r.status === "committed") {
          if (existing.has(c.key)) report.have += 1;
          else report.committed += 1;
          states.push({ msgKey: c.key, threadId: c.face.threadId, status: "committed", reason: c.reason, updatedAt: now });
          onSettled?.(c.key);
        } else {
          const reason = s(r.reason) || "error";
          bump(reason);
          states.push({ msgKey: c.key, threadId: c.face.threadId, status: "refused", reason, updatedAt: now });
          if (!RETRY_REASON.has(reason)) onSettled?.(c.key);
        }
      }
    }
    db.setShareState(spaceId, states);
  }

  /** A shared message body: cache first, then a 60-second presigned GET. */
  async readBody(spaceId: string, blobId: string): Promise<CloudResult<{ body?: { text: string; html?: string }; archived?: string }>> {
    if (!UUID.test(spaceId) || !UUID.test(blobId)) return { ok: false, error: "bad id" };
    const cached = this.deps.db.body(blobId, this.deps.nowMs()) as { text: string; html?: string } | null;
    if (cached) return { ok: true, body: cached };
    const r = await this.deps.cloud.share("read", { space_id: spaceId, blob_ids: [blobId] });
    if (!r.ok) return r;
    const blob = asRows((r.data as Row | null)?.blobs)[0];
    if (!blob) return { ok: false, error: "not found" };
    if (blob.status === "archived") return { ok: true, archived: s(blob.reason) || "ttl" };
    if (blob.status !== "ok" || typeof blob.url !== "string") return { ok: false, error: "not available" };
    const bytes = await this.deps.download(blob.url);
    if (!bytes || (typeof blob.sha256 === "string" && sha256Hex(bytes) !== blob.sha256)) return { ok: false, error: "download failed" };
    const body = unpackBody(bytes, s(blob.enc));
    if (!body) return { ok: false, error: "unreadable body" };
    const out = { text: body.text, ...(body.html ? { html: body.html } : {}) };
    this.deps.db.putBody(blobId, out, this.deps.nowMs());
    return { ok: true, body: out };
  }

  /** A shared file's bytes (checked against its SHA-256), for open or save. */
  async readFile(spaceId: string, blobId: string): Promise<CloudResult<{ bytes?: Uint8Array; archived?: string; mime?: string }>> {
    if (!UUID.test(spaceId) || !UUID.test(blobId)) return { ok: false, error: "bad id" };
    const r = await this.deps.cloud.share("read", { space_id: spaceId, blob_ids: [blobId] });
    if (!r.ok) return r;
    const blob = asRows((r.data as Row | null)?.blobs)[0];
    if (!blob) return { ok: false, error: "not found" };
    if (blob.status === "archived") return { ok: true, archived: s(blob.reason) || "ttl" };
    if (blob.status !== "ok" || typeof blob.url !== "string") return { ok: false, error: "not available" };
    const bytes = await this.deps.download(blob.url);
    if (!bytes || (typeof blob.sha256 === "string" && sha256Hex(bytes) !== blob.sha256)) return { ok: false, error: "download failed" };
    return { ok: true, bytes, mime: s(blob.mime) || "application/octet-stream" };
  }
}
