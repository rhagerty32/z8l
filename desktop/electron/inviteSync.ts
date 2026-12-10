/**
 * Glue between mail sync and the invite tables. The sync worker calls `noteIngest` after every
 * ingest (full sync, history, older pages, search hits, opens, Spaces backfill), so invites are
 * found and cached without anyone opening a thread. Everything that touches the worker's cache goes
 * through `InviteHost`, which keeps this file testable with a fake host.
 */
import { DAY_VIEW_PAD_MS, buildDayView, dayViewWindow, fetchWindowEvents, findEventByICalUID, rsvpOnCalendar, type DayView } from "./inviteCalendar.js";
import { CalendarScopeError, calendarAccess, type CalendarAccess } from "./calendarApi.js";
import { INVITE_SUBJECT } from "./inviteDetect.js";
import { resolveInviteFace, sameInviteFace } from "./inviteFace.js";
import {
  INVITE_EAGER_DAYS,
  INVITE_SCAN_VERSION,
  INVITE_SWEEP_MAX_PAGES,
  InviteScanner,
  inviteSweepQuery,
  sweepDays,
  type InviteCandidate,
  type ParsedInvite,
} from "./inviteScan.js";
import type { InviteStore } from "./inviteStore.js";
import type { GmailMessage } from "./gmailApi.js";
import type { Conversation, ConversationInvite, InviteRsvp, Message } from "./types.js";

export const SWEEP_EVERY_MS = 30 * 60_000;
export const RSVP_REFRESH_EVERY_MS = 15 * 60_000;
const META_VERSION = "inviteScanVersion";
const META_SWEPT = "inviteSweptAt";
const DAY = 86_400_000;

export type InviteHost = {
  live(): boolean;
  /** Gmail quota backoff or offline. */
  blocked(): boolean;
  conversations(): readonly Conversation[];
  /** Messages of a thread, loading them from SQLite when they are not in memory. */
  messagesOf(conversationID: string): Message[];
  /** Replace a thread's messages (same ids) and re-stamp its face. */
  replaceMessages(conversationID: string, messages: Message[]): void;
  /** Set a thread's row invite face. */
  patchInvite(conversationID: string, invite: ConversationInvite | undefined): void;
  /** Persist and push to the window. */
  commit(): void;
  selfEmails(): string[];
  scopes(): readonly string[];
  token(forceRefresh?: boolean): Promise<string>;
  store(): InviteStore | null;
  gmail: {
    messageParts(id: string): Promise<GmailMessage>;
    attachment(messageId: string, attachmentId: string): Promise<{ data?: string }>;
    messageIdPage(args: { query: string; pageToken?: string }): Promise<{ messages: { id: string; threadId: string }[]; nextPageToken?: string }>;
  };
  isRetryable(error: unknown): boolean;
  noteError(error: unknown): void;
  fetchImpl?: typeof fetch;
  now(): number;
  log?(message: string): void;
};

export type InviteDayResult = { access: CalendarAccess; view?: DayView; error?: string; revoked?: boolean };
export type InviteRsvpResult = { ok: true } | { ok: false; needsGrant?: boolean; error?: string };

export class InviteSync {
  readonly scanner: InviteScanner;
  private sweeping = false;
  private lastSweepTry = 0;
  private lastRsvpRefresh = 0;

  constructor(private readonly host: InviteHost) {
    this.scanner = new InviteScanner({
      store: {
        scanned: (ids) => this.host.store()?.scanned(ids) ?? new Set(ids),
        markScanned: (rows, result, now) => this.host.store()?.markScanned(rows, result, now),
        put: (row, now) => this.host.store()?.put(row, now),
      },
      fetchMessage: (id) => this.host.gmail.messageParts(id),
      fetchAttachment: (messageId, attachmentId) => this.host.gmail.attachment(messageId, attachmentId),
      selfEmails: () => this.host.selfEmails(),
      now: () => this.host.now(),
      blocked: () => !this.host.live() || this.host.blocked(),
      onParsed: (parsed) => this.applyParsed(parsed),
      isRetryable: (error) => {
        if (!this.host.isRetryable(error)) return false;
        this.host.noteError(error);
        return true;
      },
      log: this.host.log,
    });
  }

  /**
   * After an ingest: store invites parsed inline (full fetches), re-attach invites the tables already
   * know to messages that came back without them, queue hinted messages, and fold the mailbox-wide
   * state (newer copy, RSVP) into each touched row.
   */
  noteIngest(conversationIDs: readonly string[], priority?: "eager"): void {
    const store = this.host.store();
    if (!store || !this.host.live() || conversationIDs.length === 0) return;
    const now = this.host.now();
    const byId = new Map(this.host.conversations().map((c) => [c.id, c]));
    const lists = new Map<string, Message[]>();
    const ids: string[] = [];
    for (const id of conversationIDs) {
      if (!byId.has(id)) continue;
      const list = this.host.messagesOf(id);
      lists.set(id, list);
      for (const m of list) if (m.gmailMessageID) ids.push(m.gmailMessageID);
    }
    if (ids.length === 0) return;
    const scanned = store.scanned(ids);
    const known = store.forMessages(ids.filter((id) => scanned.has(id)));
    const candidates: InviteCandidate[] = [];
    const touched = new Set<string>();
    let changed = false;
    for (const [conversationID, list] of lists) {
      const conversation = byId.get(conversationID)!;
      let next: Message[] | null = null;
      list.forEach((message, index) => {
        const gid = message.gmailMessageID;
        if (!gid) return;
        if (message.invite) {
          if (!scanned.has(gid) || !known.has(gid)) {
            store.put({ gmailMessageID: gid, conversationID, gmailThreadID: conversation.gmailThreadID ?? "", invite: message.invite }, now);
          }
          touched.add(conversationID);
          return;
        }
        const stored = known.get(gid);
        if (stored) {
          next ??= list.slice();
          const { inviteHint: _hint, ...rest } = message;
          next[index] = { ...rest, invite: stored.invite };
          touched.add(conversationID);
          return;
        }
        if (message.inviteHint && !scanned.has(gid) && !message.isDraft) {
          const recent = now - Date.parse(message.sentAt) < INVITE_EAGER_DAYS * DAY;
          candidates.push({
            gmailMessageID: gid,
            gmailThreadID: conversation.gmailThreadID ?? "",
            conversationID,
            ...(message.inviteHint.attachmentId ? { attachmentId: message.inviteHint.attachmentId } : {}),
            priority: priority ?? (recent ? "eager" : "lazy"),
          });
        }
      });
      if (next) {
        this.host.replaceMessages(conversationID, next);
        changed = true;
      }
    }
    if (this.restamp(touched)) changed = true;
    if (changed) this.host.commit();
    if (candidates.length && this.scanner.enqueue(candidates) > 0) void this.scanner.run();
  }

  /**
   * The user opened a thread. Messages cached as full bodies by an older build never got a part-tree
   * look, so a thread that reads like an invite (subject, sender, an .ics file) is scanned now.
   */
  noteOpen(conversationID: string): void {
    const store = this.host.store();
    const conversation = this.host.conversations().find((c) => c.id === conversationID);
    if (!store || !conversation || !this.host.live()) return;
    const list = this.host.messagesOf(conversationID);
    // The scan can write the invite and the row face while this window still has the
    // body it loaded before the parse. Put the stored invite back on those messages.
    this.attachStored(conversationID, list, store);
    const current = this.host.messagesOf(conversationID);
    const looks =
      INVITE_SUBJECT.test(conversation.subject.trim()) ||
      current.some((m) => m.inviteHint || m.attachments.some((a) => /\.(ics|vcs)$/i.test(a.filename) || /calendar|ics/i.test(a.mimeType ?? "")));
    if (!looks) return;
    const scanned = store.scanned(current.map((m) => m.gmailMessageID).filter((id): id is string => Boolean(id)));
    const candidates = current
      .filter((m) => m.gmailMessageID && !m.invite && !m.isDraft && !scanned.has(m.gmailMessageID))
      .map((m) => ({ gmailMessageID: m.gmailMessageID!, gmailThreadID: conversation.gmailThreadID ?? "", conversationID, priority: "eager" as const }));
    if (candidates.length && this.scanner.enqueue(candidates) > 0) void this.scanner.run();
  }

  /** Copy invites the table already parsed onto messages that came back without them. */
  private attachStored(conversationID: string, list: Message[], store: InviteStore): void {
    const ids = list.map((m) => m.gmailMessageID).filter((id): id is string => Boolean(id));
    if (ids.length === 0) return;
    const known = store.forMessages(ids);
    let next: Message[] | null = null;
    list.forEach((message, index) => {
      const gid = message.gmailMessageID;
      if (!gid || message.invite) return;
      const stored = known.get(gid);
      if (!stored) return;
      next ??= list.slice();
      const { inviteHint: _hint, ...rest } = message;
      next[index] = { ...rest, invite: stored.invite };
    });
    if (!next) return;
    this.host.replaceMessages(conversationID, next);
    this.restamp(new Set([conversationID]));
    this.host.commit();
  }

  /** Scanner results: put each invite on its message (when the thread is cached) and restamp rows for the event. */
  applyParsed(parsed: readonly ParsedInvite[]): void {
    const byThread = new Map<string, Conversation>();
    const byId = new Map<string, Conversation>();
    for (const c of this.host.conversations()) {
      byId.set(c.id, c);
      if (c.gmailThreadID) byThread.set(c.gmailThreadID, c);
    }
    const touched = new Set<string>();
    const store = this.host.store();
    for (const item of parsed) {
      const conversation = (item.conversationID && byId.get(item.conversationID)) || byThread.get(item.gmailThreadID);
      if (conversation) {
        const list = this.host.messagesOf(conversation.id);
        const index = list.findIndex((m) => m.gmailMessageID === item.gmailMessageID);
        if (index >= 0) {
          const next = list.slice();
          const { inviteHint: _hint, ...rest } = next[index];
          next[index] = { ...rest, invite: item.invite };
          this.host.replaceMessages(conversation.id, next);
          touched.add(conversation.id);
          if (!item.conversationID && store) store.put({ ...item, conversationID: conversation.id }, this.host.now());
        }
      }
      for (const id of store?.conversationsFor(item.invite.uid) ?? []) touched.add(id);
    }
    if (touched.size) {
      this.restamp(touched);
      this.host.commit();
    }
  }

  /** Fold the newest copy of each event and the user's answer into these rows. True when a row changed. */
  restamp(conversationIDs: Iterable<string>): boolean {
    const store = this.host.store();
    if (!store) return false;
    const byId = new Map(this.host.conversations().map((c) => [c.id, c]));
    const rows = [...new Set(conversationIDs)].map((id) => byId.get(id)).filter((c): c is Conversation => Boolean(c?.invite));
    if (rows.length === 0) return false;
    const rsvps = store.rsvps(rows.map((c) => c.invite!.uid));
    let changed = false;
    for (const conversation of rows) {
      const face = conversation.invite!;
      const next = resolveInviteFace(face, store.latest(face.uid), rsvps.get(face.uid)?.response);
      if (!sameInviteFace(face, next)) {
        this.host.patchInvite(conversation.id, next);
        changed = true;
      }
    }
    return changed;
  }

  /**
   * The authoritative pass: Gmail search `filename:ics OR filename:vcs` over the eager window the
   * first time (and after a scan-version bump), then a few days back. Ids only, 5 units a page.
   */
  async sweep(force = false): Promise<number> {
    const store = this.host.store();
    const now = this.host.now();
    if (!store || this.sweeping || !this.host.live() || this.host.blocked()) return 0;
    const version = store.meta(META_VERSION);
    const sweptAt = Number(store.meta(META_SWEPT) ?? "") || null;
    if (!force && version === INVITE_SCAN_VERSION && sweptAt && now - sweptAt < SWEEP_EVERY_MS) return 0;
    if (!force && now - this.lastSweepTry < 60_000) return 0;
    this.lastSweepTry = now;
    this.sweeping = true;
    let queued = 0;
    try {
      const days = sweepDays(version, sweptAt, now);
      const byThread = new Map(this.host.conversations().filter((c) => c.gmailThreadID).map((c) => [c.gmailThreadID!, c.id]));
      if (version !== INVITE_SCAN_VERSION) queued += this.queueCachedSubjects(now);
      let pageToken: string | undefined;
      for (let page = 0; page < INVITE_SWEEP_MAX_PAGES; page += 1) {
        const result = await this.host.gmail.messageIdPage({ query: inviteSweepQuery(days), pageToken });
        queued += this.scanner.enqueue(
          result.messages.map((m) => ({ gmailMessageID: m.id, gmailThreadID: m.threadId, conversationID: byThread.get(m.threadId) ?? "", priority: "eager" as const })),
        );
        pageToken = result.nextPageToken;
        if (!pageToken) break;
      }
      store.setMeta(META_VERSION, INVITE_SCAN_VERSION);
      store.setMeta(META_SWEPT, String(now));
    } catch (error) {
      if (this.host.isRetryable(error)) this.host.noteError(error);
      else this.host.log?.(`invite sweep failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.sweeping = false;
    }
    if (queued) await this.scanner.run();
    return queued;
  }

  /**
   * Mail cached by builds before this one has no Content-Type/Content-Class headers, so the first
   * run after the upgrade also queues recent threads whose subject or sender reads like a calendar
   * message. The ledger keeps this from repeating.
   */
  private queueCachedSubjects(now: number): number {
    const recent = this.host
      .conversations()
      .filter((c) => now - Date.parse(c.lastMessageAt) < INVITE_EAGER_DAYS * DAY)
      .filter((c) => !c.invite && (INVITE_SUBJECT.test(c.subject.trim()) || /calendar-notification@google\.com/i.test(c.lastFrom ?? "")))
      .slice(0, 300);
    const candidates: InviteCandidate[] = [];
    for (const conversation of recent) {
      for (const message of this.host.messagesOf(conversation.id)) {
        if (!message.gmailMessageID || message.isDraft || message.invite) continue;
        candidates.push({ gmailMessageID: message.gmailMessageID, gmailThreadID: conversation.gmailThreadID ?? "", conversationID: conversation.id, priority: "eager" });
      }
    }
    return this.scanner.enqueue(candidates);
  }

  /** With Calendar access, read the user's answer for upcoming invites from Google Calendar. */
  async refreshRsvps(force = false): Promise<number> {
    const store = this.host.store();
    const now = this.host.now();
    if (!store || !this.host.live() || calendarAccess(this.host.scopes()) === "none") return 0;
    if (!force && now - this.lastRsvpRefresh < RSVP_REFRESH_EVERY_MS) return 0;
    this.lastRsvpRefresh = now;
    const upcoming = store.upcoming(now - DAY_VIEW_PAD_MS, 40);
    if (!upcoming.length) return 0;
    let token: string;
    try {
      token = await this.host.token();
    } catch {
      return 0;
    }
    const touched = new Set<string>();
    for (const { uid } of upcoming) {
      try {
        const match = await findEventByICalUID(token, uid, this.host.fetchImpl);
        const answer = match?.responseStatus;
        if (answer === "accepted" || answer === "declined" || answer === "tentative") store.putRsvp(uid, "", answer, "calendar", now);
        else if (match) store.clearRsvp(uid);
        for (const id of store.conversationsFor(uid)) touched.add(id);
      } catch (error) {
        if (error instanceof CalendarScopeError) break;
      }
    }
    if (touched.size && this.restampClearing(touched)) this.host.commit();
    return touched.size;
  }

  /** Restamp where an answer may also have been cleared (Calendar says "needs action" again). */
  private restampClearing(ids: Set<string>): boolean {
    const store = this.host.store();
    if (!store) return false;
    const byId = new Map(this.host.conversations().map((c) => [c.id, c]));
    let changed = false;
    for (const id of ids) {
      const conversation = byId.get(id);
      if (!conversation?.invite) continue;
      const rsvp = store.rsvps([conversation.invite.uid]).get(conversation.invite.uid)?.response;
      if (!rsvp && conversation.invite.rsvp) {
        const { rsvp: _drop, ...rest } = conversation.invite;
        this.host.patchInvite(id, rest);
        changed = true;
      }
    }
    return this.restamp(ids) || changed;
  }

  /** The user's events around an invite, for the card's day view. Needs either Calendar scope. */
  async dayView(request: unknown): Promise<InviteDayResult> {
    const access = calendarAccess(this.host.scopes());
    const parsed = dayRequest(request);
    if (!parsed) return { access, error: "Bad request" };
    if (access === "none" || !this.host.live()) return { access };
    const load = async (force: boolean) => {
      const token = await this.host.token(force);
      // Same hour-aligned window the grid draws, so an event in its first hour is never missing.
      const win = dayViewWindow(parsed.startMs, parsed.endMs);
      return buildDayView(await fetchWindowEvents(token, win, this.host.fetchImpl), parsed);
    };
    try {
      return { access, view: await load(false) };
    } catch (error) {
      if (error instanceof CalendarScopeError) {
        try {
          return { access, view: await load(true) };
        } catch (again) {
          return { access, error: again instanceof Error ? again.message : String(again), revoked: again instanceof CalendarScopeError };
        }
      }
      return { access, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * RSVP through Google Calendar (`calendar.events`). Without that scope the window asks for the
   * incremental upgrade and calls again.
   */
  async rsvp(request: unknown): Promise<InviteRsvpResult> {
    const parsed = rsvpRequest(request);
    if (!parsed) return { ok: false, error: "Bad request" };
    if (calendarAccess(this.host.scopes()) !== "events") return { ok: false, needsGrant: true };
    const self = this.host.selfEmails()[0];
    const store = this.host.store();
    if (!self || !store) return { ok: false, error: "Not signed in." };
    try {
      const token = await this.host.token();
      const match = await findEventByICalUID(token, parsed.uid, this.host.fetchImpl);
      if (!match) return { ok: false, error: "This invite is not on your Google Calendar yet. Try again in a minute." };
      await rsvpOnCalendar(token, match.id, self, parsed.response, this.host.fetchImpl);
      store.putRsvp(parsed.uid, "", parsed.response, "z8l", this.host.now());
      const ids = store.conversationsFor(parsed.uid);
      if (this.restamp(ids)) this.host.commit();
      return { ok: true };
    } catch (error) {
      if (error instanceof CalendarScopeError) return { ok: false, needsGrant: true };
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}

function dayRequest(request: unknown): { uid: string; startMs: number; endMs: number } | null {
  if (!request || typeof request !== "object") return null;
  const r = request as { uid?: unknown; startMs?: unknown; endMs?: unknown };
  if (typeof r.uid !== "string" || typeof r.startMs !== "number" || typeof r.endMs !== "number") return null;
  if (!Number.isFinite(r.startMs) || !Number.isFinite(r.endMs) || r.endMs < r.startMs || r.endMs - r.startMs > 2 * DAY) return null;
  return { uid: r.uid.slice(0, 1000), startMs: r.startMs, endMs: r.endMs };
}

function rsvpRequest(request: unknown): { uid: string; response: InviteRsvp } | null {
  if (!request || typeof request !== "object") return null;
  const r = request as { uid?: unknown; response?: unknown };
  if (typeof r.uid !== "string" || !r.uid || r.uid.length > 1000) return null;
  if (r.response !== "accepted" && r.response !== "declined" && r.response !== "tentative") return null;
  return { uid: r.uid, response: r.response };
}
