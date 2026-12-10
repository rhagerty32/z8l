/**
 * Background invite scanner. Candidates come from sync (header hints, part trees) and from the
 * `filename:ics OR filename:vcs` sweep; each confirmed message costs one messages.get (60 units),
 * plus one attachments.get (20) when the .ics is only a named attachment. Every message it looks
 * at goes into the invite_scan ledger, so a non-invite is never fetched twice.
 */
import type { GmailMessage } from "./gmailApi.js";
import { calendarParts, inviteSweepQuery } from "./inviteDetect.js";
import { parseIcs } from "./inviteParse.js";
import type { InviteStore } from "./inviteStore.js";
import { decodeBase64UrlText } from "./pkce.js";
import type { MessageInvite } from "./types.js";

/** First sweep after this build (or a fresh sign-in): parse the last ~4 months eagerly. */
export const INVITE_EAGER_DAYS = 120;
/** Later sweeps only look a few days back; new mail is also caught by header hints at sync. */
export const INVITE_RECENT_DAYS = 3;
/** Bump to re-run the eager window once (stamped in mail.sqlite meta). */
export const INVITE_SCAN_VERSION = "1";
/**
 * Bump to run the activation backfill again for everyone with Calendar connected (stamped in meta
 * as `inviteBackfill`). Version 1 ships with the backfill itself, so existing users run it once.
 */
export const INVITE_BACKFILL_VERSION = "1";
/** Pages of 100 ids one sweep may read. 20 pages = 2,000 messages, 100 units. */
export const INVITE_SWEEP_MAX_PAGES = 20;
/** Messages parsed per scanner run before yielding, so sync and opens keep the quota. */
export const INVITE_BATCH = 40;

export type InviteCandidate = {
  gmailMessageID: string;
  gmailThreadID: string;
  /** Empty when the sweep found a message whose thread is not cached yet. */
  conversationID: string;
  attachmentId?: string;
  /** Lazy candidates (older mail, search hits) wait behind eager ones. */
  priority: "eager" | "lazy";
};

export type ParsedInvite = { gmailMessageID: string; gmailThreadID: string; conversationID: string; invite: MessageInvite };

export type InviteScanDeps = {
  store: Pick<InviteStore, "scanned" | "markScanned" | "put">;
  fetchMessage: (gmailMessageID: string) => Promise<GmailMessage>;
  fetchAttachment: (gmailMessageID: string, attachmentId: string) => Promise<{ data?: string }>;
  selfEmails: () => string[];
  now: () => number;
  /** True while Gmail asked us to back off. The queue waits. */
  blocked: () => boolean;
  onParsed: (parsed: ParsedInvite[]) => void;
  /** Messages the scan ruled out (no usable VEVENT, or unreadable). Their invite hints can go. */
  onRuledOut?: (candidates: InviteCandidate[]) => void;
  /** Quota and network errors stop the run without marking the message scanned. */
  isRetryable: (error: unknown) => boolean;
  log?: (message: string) => void;
};

/** The .ics text of a fetched message: inline part data first, else the named attachment. */
export async function icsOf(
  message: GmailMessage,
  fetchAttachment: InviteScanDeps["fetchAttachment"],
  hintAttachmentId?: string,
): Promise<string | null> {
  const parts = calendarParts(message.payload);
  for (const part of parts) if (part.data) return decodeBase64UrlText(part.data);
  const attachmentId = parts.find((part) => part.attachmentId)?.attachmentId ?? hintAttachmentId;
  if (!attachmentId) return null;
  const body = await fetchAttachment(message.id, attachmentId);
  return body.data ? decodeBase64UrlText(body.data) : null;
}

/** Every calendar part a message carries, inline parts first, until one parses. */
async function parseMessage(
  message: GmailMessage,
  deps: Pick<InviteScanDeps, "fetchAttachment" | "selfEmails">,
  hintAttachmentId?: string,
): Promise<MessageInvite | null> {
  const parts = calendarParts(message.payload);
  const self = deps.selfEmails();
  // Inline parts cost nothing; a broken first part (Outlook sometimes sends an empty one) must not
  // hide a good second one.
  for (const part of parts) {
    if (!part.data) continue;
    const invite = parseIcs(decodeBase64UrlText(part.data), { selfEmails: self });
    if (invite) return invite;
  }
  const ids = [...new Set([...parts.map((part) => part.attachmentId), hintAttachmentId].filter((id): id is string => Boolean(id)))].slice(0, 3);
  for (const attachmentId of ids) {
    const body = await deps.fetchAttachment(message.id, attachmentId);
    const invite = body.data ? parseIcs(decodeBase64UrlText(body.data), { selfEmails: self }) : null;
    if (invite) return invite;
  }
  return null;
}

export class InviteScanner {
  private readonly queue = new Map<string, InviteCandidate>();
  private running: Promise<void> | null = null;
  /** Conversations that left the mailbox while their message was in flight: drop the result. */
  private readonly forgotten = new Set<string>();
  /** Message currently being fetched, so a forced re-check does not queue it twice. */
  private inFlight: string | null = null;
  /** Candidates finished (invite, none or error) since this scanner started. Progress for the backfill. */
  processed = 0;

  constructor(private readonly deps: InviteScanDeps) {}

  get pending(): number {
    return this.queue.size;
  }

  /** True when a run is draining the queue right now. */
  get busy(): boolean {
    return this.running !== null;
  }

  /**
   * Queue messages not yet in the ledger. An eager request upgrades a queued lazy one. `force`
   * skips the ledger check: the backfill's one extra look at messages that failed before.
   */
  enqueue(candidates: readonly InviteCandidate[], options: { force?: boolean } = {}): number {
    const fresh = candidates.filter((c) => c.gmailMessageID && !this.queue.has(c.gmailMessageID));
    const done = options.force ? new Set<string>() : this.deps.store.scanned(fresh.map((c) => c.gmailMessageID));
    let added = 0;
    for (const c of candidates) {
      if (!c.gmailMessageID) continue;
      const queued = this.queue.get(c.gmailMessageID);
      if (queued) {
        let next = queued;
        if (c.priority === "eager" && next.priority === "lazy") next = { ...next, priority: "eager" };
        if (c.conversationID && !next.conversationID) next = { ...next, conversationID: c.conversationID };
        if (c.attachmentId && !next.attachmentId) next = { ...next, attachmentId: c.attachmentId };
        if (next !== queued) this.queue.set(c.gmailMessageID, next);
        continue;
      }
      if (done.has(c.gmailMessageID) || c.gmailMessageID === this.inFlight) continue;
      if (c.conversationID) this.forgotten.delete(c.conversationID);
      this.queue.set(c.gmailMessageID, c);
      added += 1;
    }
    return added;
  }

  /** These threads left the mailbox: drop their queued messages and ignore results still in flight. */
  forget(conversationIDs: readonly string[]): void {
    if (conversationIDs.length === 0) return;
    const gone = new Set(conversationIDs.filter(Boolean));
    for (const [id, c] of this.queue) if (c.conversationID && gone.has(c.conversationID)) this.queue.delete(id);
    for (const id of gone) this.forgotten.add(id);
  }

  /** Drain the queue (eager first) in batches. One run at a time; callers may await it. */
  run(): Promise<void> {
    this.running ??= this.drain().finally(() => {
      this.running = null;
      this.forgotten.clear();
    });
    return this.running;
  }

  private next(): InviteCandidate[] {
    const all = [...this.queue.values()];
    const eager = all.filter((c) => c.priority === "eager");
    return (eager.length ? eager : all).slice(0, INVITE_BATCH);
  }

  private async drain(): Promise<void> {
    while (this.queue.size && !this.deps.blocked()) {
      const batch = this.next();
      const parsed: ParsedInvite[] = [];
      const ruledOut: InviteCandidate[] = [];
      const flush = () => {
        if (parsed.length) this.deps.onParsed(parsed.splice(0));
        if (ruledOut.length) this.deps.onRuledOut?.(ruledOut.splice(0));
      };
      for (const candidate of batch) {
        if (this.deps.blocked()) break;
        // An eager request may have landed while this batch ran; it goes first next round.
        const current = this.queue.get(candidate.gmailMessageID);
        if (!current) continue;
        this.inFlight = current.gmailMessageID;
        try {
          const invite = await this.scanOne(current);
          this.queue.delete(current.gmailMessageID);
          this.processed += 1;
          // The thread left while we were fetching: nothing to store or show.
          if (current.conversationID && this.forgotten.has(current.conversationID)) continue;
          if (invite) {
            this.deps.store.put(invite, this.deps.now());
            parsed.push(invite);
          } else {
            this.deps.store.markScanned([current], "none", this.deps.now());
            ruledOut.push(current);
          }
        } catch (error) {
          if (this.deps.isRetryable(error)) {
            this.deps.log?.(`invite scan paused: ${error instanceof Error ? error.message : String(error)}`);
            flush();
            return;
          }
          // A message that is gone or unreadable: recorded so it is not fetched on every sync, and
          // kept apart from `none` so the activation backfill can look once more.
          this.queue.delete(current.gmailMessageID);
          this.processed += 1;
          if (!(current.conversationID && this.forgotten.has(current.conversationID))) {
            this.deps.store.markScanned([current], "error", this.deps.now());
            ruledOut.push(current);
          }
        } finally {
          this.inFlight = null;
        }
      }
      flush();
    }
  }

  private async scanOne(candidate: InviteCandidate): Promise<ParsedInvite | null> {
    const message = await this.deps.fetchMessage(candidate.gmailMessageID);
    const invite = await parseMessage(message, this.deps, candidate.attachmentId);
    if (!invite) return null;
    const gmailThreadID = message.threadId || candidate.gmailThreadID;
    return { gmailMessageID: candidate.gmailMessageID, gmailThreadID, conversationID: candidate.conversationID, invite };
  }
}

/** Sweep window: the eager window until it has run once for this scan version, then a few days. */
export function sweepDays(lastVersion: string | null, lastSweepAt: number | null, now: number): number {
  if (lastVersion !== INVITE_SCAN_VERSION || !lastSweepAt) return INVITE_EAGER_DAYS;
  const since = Math.ceil((now - lastSweepAt) / 86_400_000) + 1;
  return Math.min(INVITE_EAGER_DAYS, Math.max(INVITE_RECENT_DAYS, since));
}

export { inviteSweepQuery };
