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

export class InviteScanner {
  private readonly queue = new Map<string, InviteCandidate>();
  private running: Promise<void> | null = null;

  constructor(private readonly deps: InviteScanDeps) {}

  get pending(): number {
    return this.queue.size;
  }

  /** Queue messages not yet in the ledger. An eager request upgrades a queued lazy one. */
  enqueue(candidates: readonly InviteCandidate[]): number {
    const fresh = candidates.filter((c) => c.gmailMessageID && !this.queue.has(c.gmailMessageID));
    const done = this.deps.store.scanned(fresh.map((c) => c.gmailMessageID));
    let added = 0;
    for (const c of candidates) {
      const queued = this.queue.get(c.gmailMessageID);
      if (queued) {
        if (c.priority === "eager" && queued.priority === "lazy") this.queue.set(c.gmailMessageID, { ...queued, priority: "eager" });
        if (c.conversationID && !queued.conversationID) this.queue.set(c.gmailMessageID, { ...this.queue.get(c.gmailMessageID)!, conversationID: c.conversationID });
        continue;
      }
      if (!c.gmailMessageID || done.has(c.gmailMessageID)) continue;
      this.queue.set(c.gmailMessageID, c);
      added += 1;
    }
    return added;
  }

  /** Drain the queue (eager first) in batches. One run at a time; callers may await it. */
  run(): Promise<void> {
    this.running ??= this.drain().finally(() => {
      this.running = null;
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
      for (const candidate of batch) {
        if (this.deps.blocked()) break;
        try {
          const result = await this.scanOne(candidate);
          this.queue.delete(candidate.gmailMessageID);
          if (result) parsed.push(result);
        } catch (error) {
          if (this.deps.isRetryable(error)) {
            this.deps.log?.(`invite scan paused: ${error instanceof Error ? error.message : String(error)}`);
            if (parsed.length) this.deps.onParsed(parsed);
            return;
          }
          // A message that is gone or unreadable is a non-invite for the ledger.
          this.queue.delete(candidate.gmailMessageID);
          this.deps.store.markScanned([candidate], "none", this.deps.now());
        }
      }
      if (parsed.length) this.deps.onParsed(parsed);
    }
  }

  private async scanOne(candidate: InviteCandidate): Promise<ParsedInvite | null> {
    const message = await this.deps.fetchMessage(candidate.gmailMessageID);
    const text = await icsOf(message, this.deps.fetchAttachment, candidate.attachmentId);
    const invite = text ? parseIcs(text, { selfEmails: this.deps.selfEmails() }) : null;
    const gmailThreadID = message.threadId || candidate.gmailThreadID;
    if (!invite) {
      this.deps.store.markScanned([candidate], "none", this.deps.now());
      return null;
    }
    const row = { gmailMessageID: candidate.gmailMessageID, gmailThreadID, conversationID: candidate.conversationID, invite };
    this.deps.store.put(row, this.deps.now());
    return row;
  }
}

/** Sweep window: the eager window until it has run once for this scan version, then a few days. */
export function sweepDays(lastVersion: string | null, lastSweepAt: number | null, now: number): number {
  if (lastVersion !== INVITE_SCAN_VERSION || !lastSweepAt) return INVITE_EAGER_DAYS;
  const since = Math.ceil((now - lastSweepAt) / 86_400_000) + 1;
  return Math.min(INVITE_EAGER_DAYS, Math.max(INVITE_RECENT_DAYS, since));
}

export { inviteSweepQuery };
