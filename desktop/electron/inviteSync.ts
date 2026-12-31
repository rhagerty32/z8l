/**
 * Glue between mail sync and the invite tables. The sync worker calls `noteIngest` after every
 * ingest (full sync, history, older pages, search hits, opens, Spaces backfill), so invites are
 * found and cached without anyone opening a thread. Everything that touches the worker's cache goes
 * through `InviteHost`, which keeps this file testable with a fake host.
 */
import { DAY_VIEW_PAD_MS, buildDayView, dayViewWindow, fetchWindowEvents, findEventByICalUID, rsvpOnCalendar, type DayView } from "./inviteCalendar.js";
import { CalendarScopeError, calendarAccess, type CalendarAccess } from "./calendarApi.js";
import { INVITE_SUBJECT, isCalendarFile } from "./inviteDetect.js";
import { resolveInviteFace, sameInviteFace } from "./inviteFace.js";
import {
  INVITE_BACKFILL_VERSION,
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
const META_BACKFILL = "inviteBackfill";
const DAY = 86_400_000;
/** Cached threads the backfill reads per slice before yielding to sync and the window. */
const BACKFILL_SLICE = 150;
/** Most messages one backfill queues for a fetch (60 units each), so a huge mailbox cannot drain the quota. */
export const BACKFILL_MAX_CANDIDATES = 1_500;
/** How often the syncing indicator hears about backfill progress while the scanner drains. */
const BACKFILL_PROGRESS_MS = 400;
/** A backfill paused by quota or a lost connection is retried by regular syncs after this long. */
export const BACKFILL_RETRY_MS = 5 * 60_000;

/** One-time backfill bookkeeping in mail.sqlite meta. `pending` survives a quit and resumes. */
export type InviteBackfillState = {
  version: string;
  status: "pending" | "done";
  reason: string;
  requestedAt: number;
  completedAt?: number;
  found?: number;
};

export type InviteBackfillResult =
  | { status: "done"; queued: number; found: number }
  | { status: "skipped"; why: "no-store" | "offline" | "no-calendar" | "complete" }
  | { status: "paused"; queued: number; found: number };

/** Progress for the shared syncing indicator. Null when the backfill is not running. */
export type InviteProgress = { label: string; done: number; total: number };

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
  /**
   * A thread's messages for reading only: memory first, else SQLite, without adopting them into the
   * worker's heap (the backfill walks every cached thread; adopting would spill them all back).
   */
  peekMessages?(conversationID: string): Message[];
  /** Messages already in memory, or undefined. Hints are only cleared where a window can see them. */
  residentMessages?(conversationID: string): Message[] | undefined;
  /** Backfill progress for the syncing indicator; null when it ends. */
  progress?(progress: InviteProgress | null): void;
  /** Let sync and IPC run between backfill slices. */
  yieldNow?(): Promise<void>;
};

export type InviteDayResult = { access: CalendarAccess; view?: DayView; error?: string; revoked?: boolean };
export type InviteRsvpResult = { ok: true } | { ok: false; needsGrant?: boolean; error?: string };

export class InviteSync {
  readonly scanner: InviteScanner;
  private sweeping = false;
  private backfillRun: Promise<InviteBackfillResult> | null = null;
  /** A paused backfill (quota, offline) is retried by the regular sync at most this often. */
  private backfillPausedAt = 0;
  /** When the user last answered each event from z8l, so a Calendar read that started earlier cannot undo it. */
  private readonly localRsvpAt = new Map<string, number>();
  /** One RSVP per event at a time: Yes then No sends in that order, never No then Yes. */
  private readonly rsvpChains = new Map<string, Promise<InviteRsvpResult>>();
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
      onRuledOut: (candidates) => this.clearHints(candidates),
      isRetryable: (error) => {
        if (!this.host.isRetryable(error)) return false;
        this.host.noteError(error);
        return true;
      },
      log: this.host.log,
    });
  }

  /**
   * Fold what the invite tables know into a thread's messages, synchronously, before anything is
   * pushed: a parsed invite goes back on a message that came back without it (SQLite reload, a
   * metadata re-sync, a sweep hit parsed before the thread was cached), and an invite hint the scan
   * already ruled out is dropped so the reader stops holding the body for a card that is not coming.
   * Returns the same array when nothing changed. Never calls `host.messagesOf` (safe from the loader).
   */
  hydrate(conversationID: string, list: Message[], gmailThreadID = ""): Message[] {
    const store = this.host.store();
    if (!store || list.length === 0) return list;
    const ids = list.filter((m) => m.gmailMessageID && (!m.invite || m.inviteHint)).map((m) => m.gmailMessageID!);
    if (ids.length === 0) return list;
    const known = store.forMessages(ids);
    const hinted = list.some((m) => m.inviteHint && !m.invite);
    const results = hinted ? store.scanResults(ids) : new Map<string, string>();
    let next: Message[] | null = null;
    list.forEach((message, index) => {
      const gid = message.gmailMessageID;
      if (!gid) return;
      const stored = known.get(gid);
      if (!message.invite && stored) {
        next ??= list.slice();
        const { inviteHint: _hint, ...rest } = message;
        next[index] = { ...rest, invite: stored.invite };
        if (!stored.conversationID) store.claim(gid, conversationID, gmailThreadID || stored.gmailThreadID);
        return;
      }
      if (message.inviteHint && (message.invite || results.get(gid) === "none" || results.get(gid) === "error")) {
        next ??= list.slice();
        const { inviteHint: _hint, ...rest } = message;
        next[index] = rest;
      }
    });
    return next ?? list;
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
    const candidates: InviteCandidate[] = [];
    const touched = new Set<string>();
    let changed = false;
    for (const conversationID of new Set(conversationIDs)) {
      const conversation = byId.get(conversationID);
      if (!conversation) continue;
      const threadID = conversation.gmailThreadID ?? "";
      let list = this.host.messagesOf(conversationID);
      const hydrated = this.hydrate(conversationID, list, threadID);
      if (hydrated !== list) {
        this.host.replaceMessages(conversationID, hydrated);
        list = hydrated;
        changed = true;
      }
      const ids = list.map((m) => m.gmailMessageID).filter((id): id is string => Boolean(id));
      if (ids.length === 0) continue;
      const scanned = store.scanned(ids);
      const inline = list.filter((m) => m.invite && m.gmailMessageID);
      const known = inline.length ? store.forMessages(inline.map((m) => m.gmailMessageID!)) : new Map();
      for (const message of list) {
        const gid = message.gmailMessageID;
        if (!gid) continue;
        if (message.invite) {
          // Parsed inline by this fetch: store it once. A stored copy of the same message is the same invite.
          if (!known.has(gid)) store.put({ gmailMessageID: gid, conversationID, gmailThreadID: threadID, invite: message.invite }, now);
          touched.add(conversationID);
          continue;
        }
        if (message.inviteHint && !scanned.has(gid) && !message.isDraft) {
          const recent = now - Date.parse(message.sentAt) < INVITE_EAGER_DAYS * DAY;
          candidates.push({
            gmailMessageID: gid,
            gmailThreadID: threadID,
            conversationID,
            ...(message.inviteHint.attachmentId ? { attachmentId: message.inviteHint.attachmentId } : {}),
            priority: priority ?? (recent ? "eager" : "lazy"),
          });
        }
      }
      if (conversation.invite) touched.add(conversationID);
    }
    if (this.restamp(touched)) changed = true;
    if (changed) this.host.commit();
    if (candidates.length && this.scanner.enqueue(candidates) > 0) void this.scanner.run();
  }

  /** Threads that left the mailbox: drop queued scans and results still in flight. */
  forget(conversationIDs: readonly string[]): void {
    this.scanner.forget(conversationIDs);
  }

  /**
   * The user opened a thread. Runs before the open is pushed, so the reader's first frame already
   * has every invite the tables know. Messages cached as full bodies by an older build never got a
   * part-tree look, so a thread that reads like an invite (subject, sender, an .ics file) is scanned
   * now, and a message with a calendar file gets a hint so the reader holds the vendor template
   * behind a loading card instead of flashing it.
   */
  noteOpen(conversationID: string): void {
    const store = this.host.store();
    const conversation = this.host.conversations().find((c) => c.id === conversationID);
    if (!store || !conversation || !this.host.live()) return;
    let list = this.host.messagesOf(conversationID);
    const hydrated = this.hydrate(conversationID, list, conversation.gmailThreadID ?? "");
    let changed = hydrated !== list;
    list = hydrated;
    const looksBySubject = INVITE_SUBJECT.test(conversation.subject.trim());
    const hasFile = (m: Message) => m.attachments.some((a) => isCalendarFile(a));
    const looks = looksBySubject || list.some((m) => m.inviteHint || hasFile(m));
    let candidates: InviteCandidate[] = [];
    if (looks) {
      const scanned = store.scanned(list.map((m) => m.gmailMessageID).filter((id): id is string => Boolean(id)));
      const open = list.filter((m) => m.gmailMessageID && !m.invite && !m.isDraft && !scanned.has(m.gmailMessageID));
      candidates = open.map((m) => ({ gmailMessageID: m.gmailMessageID!, gmailThreadID: conversation.gmailThreadID ?? "", conversationID, priority: "eager" as const }));
      if (open.some((m) => hasFile(m) && !m.inviteHint)) {
        const pending = new Set(open.map((m) => m.id));
        list = list.map((m) => (pending.has(m.id) && hasFile(m) && !m.inviteHint ? { ...m, inviteHint: { via: "part" as const } } : m));
        changed = true;
      }
    }
    if (changed) {
      this.host.replaceMessages(conversationID, list);
      this.restamp(new Set([conversationID]));
      this.host.commit();
    }
    if (candidates.length && this.scanner.enqueue(candidates) > 0) void this.scanner.run();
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
    let changed = false;
    for (const item of parsed) {
      const conversation = (item.conversationID && byId.get(item.conversationID)) || byThread.get(item.gmailThreadID);
      if (conversation) {
        if (store && !item.conversationID) store.claim(item.gmailMessageID, conversation.id, conversation.gmailThreadID ?? item.gmailThreadID);
        const list = this.host.messagesOf(conversation.id);
        const index = list.findIndex((m) => m.gmailMessageID === item.gmailMessageID);
        if (index >= 0) {
          const current = list[index];
          // Same Gmail message, same invite: a late duplicate result must not churn the open thread.
          if (!current.invite || current.inviteHint || JSON.stringify(current.invite) !== JSON.stringify(item.invite)) {
            const next = list.slice();
            const { inviteHint: _hint, ...rest } = current;
            next[index] = { ...rest, invite: item.invite };
            this.host.replaceMessages(conversation.id, next);
            changed = true;
          }
          touched.add(conversation.id);
        }
      }
      for (const id of store?.conversationsFor(item.invite.uid) ?? []) touched.add(id);
    }
    if (this.restamp(touched)) changed = true;
    if (changed) this.host.commit();
  }

  /** The scan ruled these out: drop their hints where the messages are in memory (SQLite loads drop them in `hydrate`). */
  private clearHints(candidates: readonly InviteCandidate[]): void {
    const byThread = new Map(this.host.conversations().filter((c) => c.gmailThreadID).map((c) => [c.gmailThreadID!, c.id]));
    const byConversation = new Map<string, Set<string>>();
    for (const c of candidates) {
      const id = c.conversationID || byThread.get(c.gmailThreadID);
      if (!id) continue;
      const set = byConversation.get(id) ?? new Set<string>();
      set.add(c.gmailMessageID);
      byConversation.set(id, set);
    }
    let changed = false;
    for (const [conversationID, gids] of byConversation) {
      const list = this.host.residentMessages ? this.host.residentMessages(conversationID) : this.host.messagesOf(conversationID);
      if (!list?.some((m) => m.inviteHint && !m.invite && m.gmailMessageID && gids.has(m.gmailMessageID))) continue;
      this.host.replaceMessages(
        conversationID,
        list.map((m) => {
          if (!m.inviteHint || m.invite || !m.gmailMessageID || !gids.has(m.gmailMessageID)) return m;
          const { inviteHint: _hint, ...rest } = m;
          return rest;
        }),
      );
      changed = true;
    }
    if (changed) this.host.commit();
  }

  /** Fold the newest copy of each event and the user's answer into these rows. True when a row changed. */
  restamp(conversationIDs: Iterable<string>): boolean {
    const store = this.host.store();
    if (!store) return false;
    const byId = new Map(this.host.conversations().map((c) => [c.id, c]));
    const rows = [...new Set(conversationIDs)].map((id) => byId.get(id)).filter((c): c is Conversation => Boolean(c?.invite));
    if (rows.length === 0) return false;
    let changed = false;
    for (const conversation of rows) {
      const face = conversation.invite!;
      const next = resolveInviteFace(face, store.latest(face.uid, face.recurrenceId ?? ""), store.effectiveRsvp(face.uid, face.recurrenceId ?? "")?.response);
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
   * The scan version is stamped only once the queue it filled has drained, so a quit or a quota
   * pause in the middle of the eager window runs it again next time (the ledger skips what is done).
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
    let listed = false;
    try {
      const days = sweepDays(version, sweptAt, now);
      if (version !== INVITE_SCAN_VERSION) queued += this.queueCachedSubjects(now);
      queued += await this.listSweep(days);
      listed = true;
      store.setMeta(META_SWEPT, String(now));
    } catch (error) {
      if (this.host.isRetryable(error)) this.host.noteError(error);
      else this.host.log?.(`invite sweep failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.sweeping = false;
    }
    if (queued || this.scanner.pending) await this.scanner.run();
    if (listed && this.scanner.pending === 0 && version !== INVITE_SCAN_VERSION) store.setMeta(META_VERSION, INVITE_SCAN_VERSION);
    return queued;
  }

  /** Queue every sweep hit in the window. The thread map is re-read per page: sync may cache threads meanwhile. */
  private async listSweep(days: number): Promise<number> {
    let queued = 0;
    let pageToken: string | undefined;
    for (let page = 0; page < INVITE_SWEEP_MAX_PAGES; page += 1) {
      const result = await this.host.gmail.messageIdPage({ query: inviteSweepQuery(days), pageToken });
      const byThread = new Map(this.host.conversations().filter((c) => c.gmailThreadID).map((c) => [c.gmailThreadID!, c.id]));
      queued += this.scanner.enqueue(
        result.messages.map((m) => ({ gmailMessageID: m.id, gmailThreadID: m.threadId, conversationID: byThread.get(m.threadId) ?? "", priority: "eager" as const })),
      );
      pageToken = result.nextPageToken;
      if (!pageToken) break;
    }
    return queued;
  }

  private peek(conversationID: string): Message[] {
    return this.host.peekMessages ? this.host.peekMessages(conversationID) : this.host.messagesOf(conversationID);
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
      for (const message of this.peek(conversation.id)) {
        if (!message.gmailMessageID || message.isDraft || message.invite) continue;
        candidates.push({ gmailMessageID: message.gmailMessageID, gmailThreadID: conversation.gmailThreadID ?? "", conversationID: conversation.id, priority: "eager" });
      }
    }
    return this.scanner.enqueue(candidates);
  }

  // ---------- activation backfill ----------

  backfillState(): InviteBackfillState | null {
    const raw = this.host.store()?.meta(META_BACKFILL);
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as InviteBackfillState;
      return value && typeof value.version === "string" && (value.status === "pending" || value.status === "done") ? value : null;
    } catch {
      return null;
    }
  }

  /** True when Calendar is connected and this build's backfill has not finished for this mailbox. */
  needsBackfill(): boolean {
    if (calendarAccess(this.host.scopes()) === "none") return false;
    const state = this.backfillState();
    return !state || state.version !== INVITE_BACKFILL_VERSION || state.status !== "done";
  }

  /** Calendar was just connected (or its scope upgraded): run the backfill again from the top. */
  requestBackfill(reason: string): Promise<InviteBackfillResult> {
    const store = this.host.store();
    if (!store) return Promise.resolve({ status: "skipped", why: "no-store" });
    const state: InviteBackfillState = { version: INVITE_BACKFILL_VERSION, status: "pending", reason, requestedAt: this.host.now() };
    store.setMeta(META_BACKFILL, JSON.stringify(state));
    return this.backfill();
  }

  /** Startup and every sync: an existing user upgrading to this build, or a backfill a quit interrupted, runs now. */
  ensureBackfill(): Promise<InviteBackfillResult> {
    if (this.backfillRun) return this.backfillRun;
    if (!this.needsBackfill()) return Promise.resolve({ status: "skipped", why: calendarAccess(this.host.scopes()) === "none" ? "no-calendar" : "complete" });
    // Paused a moment ago (quota): the per-minute sync must not walk every cached thread again each time.
    if (this.backfillPausedAt && this.host.now() - this.backfillPausedAt < BACKFILL_RETRY_MS) {
      return Promise.resolve({ status: "paused", queued: 0, found: 0 });
    }
    return this.backfill();
  }

  /** The running backfill, if any (the sync worker waits on it in the first-sync pipeline). */
  get backfilling(): Promise<InviteBackfillResult> | null {
    return this.backfillRun;
  }

  /**
   * Re-check the mailbox for messages that parse as calendar invites and convert them:
   * 1. cached threads: stored invites go back on their messages; hinted messages, messages with a
   *    calendar file, and recent invite-looking subjects are queued; earlier `error` and unreadable
   *    calendar files get one more look (parser fixes since then may read them now);
   * 2. the full eager-window `filename:ics OR filename:vcs` sweep;
   * 3. the scanner drains, parsing and storing each invite, attaching it, and restamping rows.
   * One run at a time. Interrupted (quit, quota), it stays `pending` and resumes; the ledger makes
   * the second pass cheap. Done is stamped once per INVITE_BACKFILL_VERSION.
   */
  backfill(): Promise<InviteBackfillResult> {
    this.backfillRun ??= this.runBackfill()
      .then((result) => {
        this.backfillPausedAt = result.status === "paused" ? this.host.now() : 0;
        return result;
      })
      .finally(() => {
        this.backfillRun = null;
        this.host.progress?.(null);
      });
    return this.backfillRun;
  }

  private async runBackfill(): Promise<InviteBackfillResult> {
    const store = this.host.store();
    if (!store) return { status: "skipped", why: "no-store" };
    if (!this.host.live()) return { status: "skipped", why: "offline" };
    const prior = this.backfillState();
    if (!prior || prior.version !== INVITE_BACKFILL_VERSION || prior.status !== "pending") {
      store.setMeta(
        META_BACKFILL,
        JSON.stringify({ version: INVITE_BACKFILL_VERSION, status: "pending", reason: prior ? "upgrade" : "first-run", requestedAt: this.host.now() } satisfies InviteBackfillState),
      );
    }
    const label = "Finding calendar invites…";
    const report = (done: number, total: number) => this.host.progress?.({ label, done, total: Math.max(total, done, 1) });
    const conversations = this.host.conversations().slice();
    report(0, conversations.length + 1);
    const now = this.host.now();
    const plain: InviteCandidate[] = [];
    const recheck: InviteCandidate[] = [];
    const touched = new Set<string>();
    let changed = false;
    // 1. Cached threads, a slice at a time.
    for (let i = 0; i < conversations.length; i += BACKFILL_SLICE) {
      if (!this.host.live()) return { status: "paused", queued: 0, found: 0 };
      const slice = conversations.slice(i, i + BACKFILL_SLICE);
      for (const conversation of slice) {
        if (plain.length + recheck.length >= BACKFILL_MAX_CANDIDATES) break;
        const r = this.backfillThread(conversation, now, plain, recheck);
        if (r.changed) changed = true;
        if (r.touched) touched.add(conversation.id);
      }
      report(Math.min(conversations.length, i + slice.length), conversations.length + 1);
      if (i + BACKFILL_SLICE < conversations.length) await this.host.yieldNow?.();
    }
    for (const row of store.errored(200)) {
      recheck.push({ gmailMessageID: row.gmailMessageID, gmailThreadID: "", conversationID: row.conversationID, priority: "lazy" });
    }
    if (this.restamp(touched)) changed = true;
    if (changed) this.host.commit();
    let queued = this.scanner.enqueue(plain) + this.scanner.enqueue(recheck.slice(0, Math.max(0, BACKFILL_MAX_CANDIDATES - plain.length)), { force: true });
    // 2. The mailbox-wide sweep over the eager window.
    let listed = false;
    if (!this.host.blocked()) {
      try {
        queued += await this.listSweep(INVITE_EAGER_DAYS);
        listed = true;
      } catch (error) {
        if (this.host.isRetryable(error)) this.host.noteError(error);
        else this.host.log?.(`invite backfill sweep failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    // 3. Drain, reporting progress to the syncing indicator.
    const before = store.counts().invites;
    const base = this.scanner.processed;
    const tick = () => {
      const done = this.scanner.processed - base;
      report(conversations.length + done, conversations.length + done + this.scanner.pending + 1);
    };
    tick();
    const timer = setInterval(tick, BACKFILL_PROGRESS_MS);
    try {
      await this.scanner.run();
    } finally {
      clearInterval(timer);
    }
    const found = Math.max(0, store.counts().invites - before);
    if (!listed || this.scanner.pending > 0 || !this.host.live()) return { status: "paused", queued, found };
    store.setMeta(
      META_BACKFILL,
      JSON.stringify({
        version: INVITE_BACKFILL_VERSION,
        status: "done",
        reason: this.backfillState()?.reason ?? "backfill",
        requestedAt: this.backfillState()?.requestedAt ?? now,
        completedAt: this.host.now(),
        found,
      } satisfies InviteBackfillState),
    );
    // The backfill covered the eager window and the cached subjects: the regular sweep need not repeat it.
    store.setMeta(META_VERSION, INVITE_SCAN_VERSION);
    store.setMeta(META_SWEPT, String(now));
    this.host.log?.(`invite backfill done: ${queued} queued, ${found} new invites`);
    if (calendarAccess(this.host.scopes()) !== "none") void this.refreshRsvps(true).catch(() => undefined);
    return { status: "done", queued, found };
  }

  /** One cached thread in the backfill. Reads without adopting; touches the heap only when something changes. */
  private backfillThread(
    conversation: Conversation,
    now: number,
    plain: InviteCandidate[],
    recheck: InviteCandidate[],
  ): { changed: boolean; touched: boolean } {
    const store = this.host.store();
    if (!store || conversation.forkParentID) return { changed: false, touched: false };
    const peeked = this.peek(conversation.id);
    if (peeked.length === 0) return { changed: false, touched: false };
    const threadID = conversation.gmailThreadID ?? "";
    let changed = false;
    let list = peeked;
    const hydrated = this.hydrate(conversation.id, peeked, threadID);
    if (hydrated !== peeked) {
      // Load into the heap only now, so the write goes through the normal replace + spill path.
      list = this.hydrate(conversation.id, this.host.messagesOf(conversation.id), threadID);
      this.host.replaceMessages(conversation.id, list);
      changed = true;
    }
    const recent = now - Date.parse(conversation.lastMessageAt) < INVITE_EAGER_DAYS * DAY;
    const looks = recent && (INVITE_SUBJECT.test(conversation.subject.trim()) || /calendar-notification@google\.com/i.test(conversation.lastFrom ?? ""));
    const open = list.filter((m) => m.gmailMessageID && !m.invite && !m.isDraft);
    if (open.length) {
      const results = store.scanResults(open.map((m) => m.gmailMessageID!));
      for (const m of open) {
        const gid = m.gmailMessageID!;
        const file = m.attachments.some((a) => isCalendarFile(a));
        const result = results.get(gid);
        const candidate: InviteCandidate = {
          gmailMessageID: gid,
          gmailThreadID: threadID,
          conversationID: conversation.id,
          ...(m.inviteHint?.attachmentId ? { attachmentId: m.inviteHint.attachmentId } : {}),
          priority: recent ? "eager" : "lazy",
        };
        if (!result) {
          if (m.inviteHint || file || looks) plain.push(candidate);
        } else if (result === "error" || (result === "none" && file)) {
          // A calendar file that did not parse before: one more look per backfill version.
          recheck.push(candidate);
        }
      }
    }
    return { changed, touched: Boolean(conversation.invite) || list.some((m) => m.invite) };
  }

  /** With Calendar access, read the user's answer for upcoming invites from Google Calendar. */
  async refreshRsvps(force = false): Promise<number> {
    const store = this.host.store();
    const now = this.host.now();
    if (!store || !this.host.live() || calendarAccess(this.host.scopes()) === "none") return 0;
    if (!force && now - this.lastRsvpRefresh < RSVP_REFRESH_EVERY_MS) return 0;
    this.lastRsvpRefresh = now;
    const startedAt = this.host.now();
    const upcoming = store.upcoming(now - DAY_VIEW_PAD_MS, 40);
    if (!upcoming.length) return 0;
    let token: string;
    try {
      token = await this.host.token();
    } catch {
      return 0;
    }
    const touched = new Set<string>();
    for (const { uid, recurrenceId, startMs } of upcoming) {
      try {
        const match = await findEventByICalUID(token, uid, this.host.fetchImpl, { recurrenceId, startMs });
        // The user answered from z8l while this read was in flight: theirs is newer than Calendar's.
        if ((this.localRsvpAt.get(rsvpKey(uid, recurrenceId)) ?? -1) >= startedAt) continue;
        const answer = match?.responseStatus;
        if (answer === "accepted" || answer === "declined" || answer === "tentative") {
          store.putRsvp(uid, recurrenceId, answer, "calendar", now);
        } else if (answer === "needsAction") {
          // Only an explicit "needs action" from the user's own attendee entry clears a saved
          // answer. A matched copy with no self entry (organizer's copy, hidden guest list,
          // alias) says nothing about their answer and must leave it alone.
          store.clearRsvp(uid, recurrenceId);
          this.host.log?.(`invite rsvp refresh: calendar needsAction, cleared local answer occurrence=${recurrenceId ? "yes" : "no"}`);
        } else if (match && store.rsvp(uid, recurrenceId)) {
          this.host.log?.(`invite rsvp refresh: matched copy has no self answer, kept local answer occurrence=${recurrenceId ? "yes" : "no"}`);
        }
        for (const id of store.conversationsFor(uid)) touched.add(id);
      } catch (error) {
        if (error instanceof CalendarScopeError) break;
        this.host.log?.(`invite rsvp refresh failed: ${error instanceof Error ? error.message.slice(0, 160) : "unknown error"}`);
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
      const rsvp = store.effectiveRsvp(conversation.invite.uid, conversation.invite.recurrenceId ?? "")?.response;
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
  rsvp(request: unknown): Promise<InviteRsvpResult> {
    const parsed = rsvpRequest(request);
    if (!parsed) return Promise.resolve({ ok: false, error: "Bad request" });
    const key = rsvpKey(parsed.uid, parsed.recurrenceId);
    const previous = this.rsvpChains.get(key) ?? Promise.resolve({ ok: true } as InviteRsvpResult);
    const next = previous.catch(() => undefined).then(() => this.sendRsvp(parsed));
    this.rsvpChains.set(key, next);
    void next.finally(() => {
      if (this.rsvpChains.get(key) === next) this.rsvpChains.delete(key);
    });
    return next;
  }

  private async sendRsvp(parsed: { uid: string; recurrenceId: string; startMs?: number; response: InviteRsvp }): Promise<InviteRsvpResult> {
    if (calendarAccess(this.host.scopes()) !== "events") return { ok: false, needsGrant: true };
    const account = this.host.selfEmails()[0];
    const store = this.host.store();
    if (!account || !store) return { ok: false, error: "Not signed in." };
    const occurrence = parsed.recurrenceId ? "yes" : "no";
    try {
      const token = await this.host.token();
      const match = await findEventByICalUID(token, parsed.uid, this.host.fetchImpl, {
        recurrenceId: parsed.recurrenceId,
        startMs: parsed.startMs,
      });
      if (!match) {
        this.host.log?.(`invite rsvp ${parsed.response} failed: no calendar match occurrence=${occurrence}`);
        return { ok: false, error: "This invite is not on your Google Calendar yet. Try again in a minute." };
      }
      if (match.status === "cancelled") {
        this.host.log?.(`invite rsvp ${parsed.response} failed: event cancelled occurrence=${occurrence}`);
        return { ok: false, error: "This invite was canceled on your calendar." };
      }
      // Answer as the attendee Google has on the event (an alias or group address), not blindly
      // as the account email — the wrong email PATCHes successfully and changes nothing.
      const self = match.selfEmail ?? account;
      await rsvpOnCalendar(token, match.id, self, parsed.response, this.host.fetchImpl);
      const at = this.host.now();
      this.localRsvpAt.set(rsvpKey(parsed.uid, parsed.recurrenceId), at);
      store.putRsvp(parsed.uid, parsed.recurrenceId, parsed.response, "z8l", at);
      const ids = store.conversationsFor(parsed.uid);
      if (this.restamp(ids)) this.host.commit();
      this.host.log?.(
        `invite rsvp ${parsed.response} saved occurrence=${occurrence} matchedSelf=${match.selfEmail ? "yes" : "no"} alias=${match.selfEmail && match.selfEmail !== account.toLowerCase() ? "yes" : "no"} verified=yes`,
      );
      return { ok: true };
    } catch (error) {
      this.host.log?.(
        `invite rsvp ${parsed.response} failed occurrence=${occurrence}: ${error instanceof Error ? error.message.slice(0, 160) : "unknown error"}`,
      );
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

function rsvpKey(uid: string, recurrenceId: string): string {
  return `${uid}\u0000${recurrenceId}`;
}

function rsvpRequest(request: unknown): { uid: string; recurrenceId: string; startMs?: number; response: InviteRsvp } | null {
  if (!request || typeof request !== "object") return null;
  const r = request as { uid?: unknown; recurrenceId?: unknown; startMs?: unknown; response?: unknown };
  if (typeof r.uid !== "string" || !r.uid || r.uid.length > 1000) return null;
  if (r.recurrenceId !== undefined && (typeof r.recurrenceId !== "string" || r.recurrenceId.length > 100)) return null;
  if (r.startMs !== undefined && (typeof r.startMs !== "number" || !Number.isFinite(r.startMs))) return null;
  if (r.response !== "accepted" && r.response !== "declined" && r.response !== "tentative") return null;
  return {
    uid: r.uid,
    recurrenceId: typeof r.recurrenceId === "string" ? r.recurrenceId : "",
    ...(typeof r.startMs === "number" ? { startMs: r.startMs } : {}),
    response: r.response,
  };
}
