import { otpCodeForThread } from "../electron/otpNotice.ts";
import type { Mailbox } from "./types.ts";

/**
 * Sign-in code mail archives itself shortly after it lands. The code is the
 * whole point of the thread, and once it has been copied the thread is just
 * inbox clutter. Archiving (not trash) keeps it findable in Archive and in search.
 *
 * The delay runs from when this app first sees the thread, not from the
 * message timestamp: a poll can surface mail a minute late, and the reader
 * still gets the full window to copy the code. Only recent, unread code mail
 * arms, though: a code thread that sat in the inbox while the app was closed
 * for a weekend is the reader's to triage, not a launch sweep's to hide, and
 * mail already read elsewhere is never armed.
 *
 * A thread the reader is looking at is never archived under them. The timer
 * rechecks instead, so it archives one recheck after they move on.
 */

/** How long a sign-in code thread stays in the inbox once seen. */
export const OTP_AUTO_ARCHIVE_DELAY_MS = 30_000;

/** How often a due archive rechecks while the thread is open or being composed in. */
export const OTP_AUTO_ARCHIVE_RECHECK_MS = 30_000;

/**
 * A code thread only arms while the message is this fresh. Sign-in codes
 * expire in about this long anyway; older than that, the thread is ordinary
 * inbox mail the reader has not triaged yet.
 */
export const OTP_AUTO_ARCHIVE_MAX_AGE_MS = 10 * 60_000;

/** Handled keys kept across restarts. Older ones fall off; those threads are long archived. */
export const OTP_AUTO_ARCHIVE_HANDLED_CAP = 500;

export type OtpArchiveCandidate = {
  id: string;
  mailbox: Mailbox;
  subject: string;
  preview?: string;
  lastMessageAt: string;
  unread?: boolean;
  pinnedAt?: string | null;
  starred?: boolean;
  important?: boolean;
  hasDraft?: boolean;
  forwardParentID?: string;
  /** Signature rollup. E-sign threads are never code mail, matching the list row. */
  esign?: unknown;
};

export type OtpArchiveMessage = { body?: string; fromSelf?: boolean; isDraft?: boolean };

/**
 * One arming per newest message. A fresh code in the same thread re-arms;
 * restoring an already-handled thread by hand does not.
 */
export function otpArchiveKey(conversation: Pick<OtpArchiveCandidate, "id" | "lastMessageAt">): string {
  return `${conversation.id}:${conversation.lastMessageAt}`;
}

/** Cheap row checks, before any code detection runs. */
function passesRowChecks(conversation: OtpArchiveCandidate): boolean {
  return (
    conversation.mailbox === "inbox" &&
    !conversation.pinnedAt &&
    !conversation.starred &&
    !conversation.important &&
    !conversation.hasDraft &&
    !conversation.forwardParentID &&
    !conversation.esign
  );
}

/**
 * True when this inbox thread's newest incoming mail carries a numeric
 * sign-in code. Auto-archive is stricter than the copy-code banner: an
 * alphanumeric token near a keyword is enough to offer a copy, not enough
 * to hide the thread.
 */
export function isOtpAutoArchiveEligible(
  conversation: OtpArchiveCandidate,
  messages?: OtpArchiveMessage[],
): boolean {
  if (!passesRowChecks(conversation)) return false;
  const loaded = messages && messages.length > 0 ? messages : undefined;
  const code = otpCodeForThread(conversation.subject, loaded, conversation.preview);
  return code !== null && /^\d{4,8}$/.test(code);
}

/** Recent and unread: the only code mail that may arm an auto-archive. */
export function isOtpAutoArchiveFresh(
  conversation: Pick<OtpArchiveCandidate, "lastMessageAt" | "unread">,
  now: number,
  maxAgeMs: number = OTP_AUTO_ARCHIVE_MAX_AGE_MS,
): boolean {
  if (conversation.unread !== true) return false;
  const at = Date.parse(conversation.lastMessageAt);
  if (!Number.isFinite(at)) return false;
  // A future-dated message (sender clock skew, a scheduled send surfacing
  // early) must not arm now and archive before the reader could see it.
  // Small skew is normal; beyond it, wait until the timestamp is real.
  if (at - now > 5 * 60_000) return false;
  return now - at <= maxAgeMs;
}

export type OtpAutoArchiveDeps = {
  isEnabled: () => boolean;
  /** The reader has this thread open, selected, checked, or is composing. */
  isInteracting: (id: string) => boolean;
  /** Fresh row at fire time, so a pin or a fuller body can still call it off. */
  current: (
    id: string,
  ) => { conversation: OtpArchiveCandidate; messages?: OtpArchiveMessage[] } | undefined;
  archive: (id: string) => void;
  loadHandled: () => string[];
  saveHandled: (keys: string[]) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  delayMs?: number;
  recheckMs?: number;
  now?: () => number;
  maxAgeMs?: number;
};

export class OtpAutoArchiveScheduler {
  private readonly deps: OtpAutoArchiveDeps;
  private readonly pending = new Map<string, { id: string; timer: unknown }>();
  private readonly detected = new Map<string, boolean>();
  private handled: Set<string> | null = null;

  constructor(deps: OtpAutoArchiveDeps) {
    this.deps = deps;
  }

  /**
   * Scan the mailbox and arm timers for code threads not seen before.
   * Call whenever conversations or messages change, and when the setting flips.
   */
  observe(
    conversations: readonly OtpArchiveCandidate[],
    messagesById: Readonly<Record<string, OtpArchiveMessage[] | undefined>>,
  ): void {
    if (!this.deps.isEnabled()) {
      this.cancelAll();
      return;
    }
    this.ensureHandled();
    const byId = new Map(conversations.map((conversation) => [conversation.id, conversation]));
    // A pending thread the reader already moved out of the inbox by hand is
    // done: cancelling here means restoring it later does not re-archive it.
    for (const [key, entry] of [...this.pending]) {
      const conversation = byId.get(entry.id);
      if (conversation && conversation.mailbox !== "inbox") {
        this.cancel(key);
        this.markHandled(key);
      }
    }
    const now = this.deps.now?.() ?? Date.now();
    for (const conversation of conversations) {
      if (!passesRowChecks(conversation)) continue;
      const key = otpArchiveKey(conversation);
      if (this.handled?.has(key) || this.pending.has(key)) continue;
      // No launch sweep: code mail that is old, or already read, never arms.
      // Marking it handled keeps every later scan from re-deciding it; a
      // newer message in the thread re-arms under its own key.
      if (!isOtpAutoArchiveFresh(conversation, now, this.deps.maxAgeMs)) {
        // Future-dated mail is not handled yet: re-evaluate once its
        // timestamp is real, instead of suppressing it forever.
        const at = Date.parse(conversation.lastMessageAt);
        const futureDated = Number.isFinite(at) && at - now > 5 * 60_000;
        if (!futureDated && this.detect(conversation, messagesById[conversation.id])) this.markHandled(key);
        continue;
      }
      if (!this.detect(conversation, messagesById[conversation.id])) continue;
      this.schedule(key, conversation.id, this.deps.delayMs ?? OTP_AUTO_ARCHIVE_DELAY_MS);
    }
  }

  dispose(): void {
    this.cancelAll();
  }

  private detect(conversation: OtpArchiveCandidate, messages?: OtpArchiveMessage[]): boolean {
    const loaded = messages && messages.length > 0;
    const cacheKey = `${otpArchiveKey(conversation)}|${loaded ? 1 : 0}|${conversation.preview ?? ""}`;
    const cached = this.detected.get(cacheKey);
    if (cached !== undefined) return cached;
    const result = isOtpAutoArchiveEligible(conversation, messages);
    if (this.detected.size > 2000) this.detected.clear();
    this.detected.set(cacheKey, result);
    return result;
  }

  private schedule(key: string, id: string, ms: number): void {
    const setTimer = this.deps.setTimer ?? ((fn, delay) => setTimeout(fn, delay));
    const timer = setTimer(() => this.fire(key, id), ms);
    this.pending.set(key, { id, timer });
  }

  private fire(key: string, id: string): void {
    this.pending.delete(key);
    if (!this.deps.isEnabled()) return;
    const current = this.deps.current(id);
    if (!current) return;
    // A newer message re-arms under its own key; this timer is stale.
    if (otpArchiveKey(current.conversation) !== key) return;
    if (!isOtpAutoArchiveEligible(current.conversation, current.messages)) {
      // Pinned, drafted on, or the loaded body has no code after all.
      // (Read since it armed still archives: the reader got the code,
      // and isInteracting above protects a thread still open.)
      this.markHandled(key);
      return;
    }
    if (this.deps.isInteracting(id)) {
      this.schedule(key, id, this.deps.recheckMs ?? OTP_AUTO_ARCHIVE_RECHECK_MS);
      return;
    }
    this.markHandled(key);
    this.deps.archive(id);
  }

  private cancel(key: string): void {
    const entry = this.pending.get(key);
    if (!entry) return;
    this.pending.delete(key);
    const clearTimer = this.deps.clearTimer ?? ((handle) => clearTimeout(handle as never));
    clearTimer(entry.timer);
  }

  private cancelAll(): void {
    for (const key of [...this.pending.keys()]) this.cancel(key);
  }

  private ensureHandled(): void {
    if (this.handled) return;
    try {
      this.handled = new Set(this.deps.loadHandled());
    } catch {
      this.handled = new Set();
    }
  }

  private markHandled(key: string): void {
    this.ensureHandled();
    if (!this.handled || this.handled.has(key)) return;
    this.handled.add(key);
    if (this.handled.size > OTP_AUTO_ARCHIVE_HANDLED_CAP) {
      this.handled = new Set([...this.handled].slice(-OTP_AUTO_ARCHIVE_HANDLED_CAP));
    }
    try {
      this.deps.saveHandled([...this.handled]);
    } catch {
      // Persistence is a guard against re-archiving, not a requirement to archive.
    }
  }
}
