import type { GmailHistoryRecord } from "./gmailApi.js";
import { parseSender } from "./mailAddress.js";

/** How often the quit-time watcher asks Gmail what changed. The open app uses the live relay instead. */
export const MAIL_WATCH_POLL_MS = 45_000;
export const MAIL_WATCH_TICK_MS = 5_000;
export const MAIL_WATCH_MAX_BANNERS = 8;

export type MailWatchPrefs = {
  enabled: boolean;
  mutedSenders: string[];
  mutedThreadIDs: string[];
  /** Gmail labels for hidden sidebar rows. New mail with one of these labels does not banner. */
  skipLabelIds: string[];
};

const SKIP_LABEL_IDS = new Set(["CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"]);

export type MailWatchState = {
  historyByEmail: Record<string, string>;
};

export function emptyMailWatchPrefs(): MailWatchPrefs {
  return { enabled: true, mutedSenders: [], mutedThreadIDs: [], skipLabelIds: [] };
}

export function parseMailWatchPrefs(raw: unknown): MailWatchPrefs {
  const base = emptyMailWatchPrefs();
  if (!raw || typeof raw !== "object") return base;
  const record = raw as Record<string, unknown>;
  return {
    enabled: record.enabled !== false,
    mutedSenders: stringList(record.mutedSenders),
    mutedThreadIDs: stringList(record.mutedThreadIDs),
    skipLabelIds: stringList(record.skipLabelIds).filter((id) => SKIP_LABEL_IDS.has(id)),
  };
}

export function parseMailWatchState(raw: unknown): MailWatchState {
  const historyByEmail: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return { historyByEmail };
  const map = (raw as { historyByEmail?: unknown }).historyByEmail;
  if (!map || typeof map !== "object") return { historyByEmail };
  for (const [email, id] of Object.entries(map)) {
    if (typeof id === "string" && id.trim()) historyByEmail[email.toLowerCase()] = id.trim();
  }
  return { historyByEmail };
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

export function shouldSkipLabels(labels: readonly string[] | undefined, skipLabelIds: readonly string[] = []): boolean {
  const set = new Set(labels ?? []);
  if (set.has("SENT") || set.has("DRAFT") || set.has("SPAM") || set.has("TRASH")) return true;
  // A banner is for new inbox mail the reader has not seen. Filter-archived
  // mail (no INBOX) and mail already read on another device (no UNREAD)
  // must not banner, and must not overwrite the clipboard with a stale code.
  if (!set.has("INBOX") || !set.has("UNREAD")) return true;
  return skipLabelIds.some((id) => set.has(id));
}

/** Newest first, capped: a burst banners its newest mail, not its oldest. */
export function newestBannerIDs(ids: readonly string[], cap: number): string[] {
  return [...ids].reverse().slice(0, Math.max(0, cap));
}

export function addedMessageIDs(records: readonly GmailHistoryRecord[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    for (const wrapper of record.messagesAdded ?? []) {
      const id = wrapper.message?.id?.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

export function parseFrom(raw: string): { name: string; email: string } {
  const parsed = parseSender(raw);
  // A banner for a bounce (`MAILER-DAEMON`) still shows; the name stands in for the address.
  if (parsed) return parsed.email ? parsed : { name: parsed.name, email: parsed.name };
  return { name: "", email: raw.trim() };
}

export function senderMuted(email: string, rules: readonly string[]): boolean {
  const key = email.trim().toLowerCase();
  if (!key) return false;
  return rules.some((rule) => {
    const item = rule.trim().toLowerCase();
    return item.startsWith("@") ? key.endsWith(item) : key === item;
  });
}

export function headerValue(
  headers: readonly { name: string; value: string }[] | undefined,
  name: string,
): string {
  const found = headers?.find((header) => header.name.toLowerCase() === name.toLowerCase());
  return found?.value?.trim() ?? "";
}

/**
 * True when `pidText` is a live z8l window, not this watcher. `command` is `ps` output for that pid.
 * A dead or recycled pid must not suppress banners.
 */
/** Apple push is already covering this Mac, so the quit-time poll must not post a second banner. */
export function remotePushCoversBanners(stamp: string | null): boolean {
  return stamp?.trim() === "1";
}

export function uiProcessIsRunning(pidText: string | null, command: string | null, selfPid: number): boolean {
  const pid = Number(pidText?.trim());
  if (!Number.isInteger(pid) || pid <= 0 || pid === selfPid) return false;
  const line = command?.trim() ?? "";
  if (!line) return false;
  if (line.includes("--mailwatch")) return false;
  return /Electron|z8l/.test(line);
}

/** /Applications/z8l.app from …/z8l.app/Contents/MacOS/z8l, or null outside a bundle. */
export function appBundleFromExecutable(execPath: string): string | null {
  const marker = ".app/Contents/MacOS/";
  const at = execPath.indexOf(marker);
  return at > 0 ? execPath.slice(0, at + ".app".length) : null;
}

/** Gmail drops a history cursor after about a week, or answers 400 when the id is unusable. */
export function mailWatchHistoryExpired(
  error: { isNotFound?: boolean; status?: number; name?: string } | null | undefined,
): boolean {
  if (!error) return false;
  // A history delta too large to page through is expiry by another name:
  // without reseeding, the watcher replays the same oversized delta every
  // poll and never banners again.
  if (error.name === "GmailHistoryTooLargeError") return true;
  return error.isNotFound === true || error.status === 400 || error.status === 404;
}

/**
 * After history expires, catch-up listing must succeed before the cursor may move.
 * Banners still post when the watcher is allowed to show them.
 */
export function mailWatchExpiryPlan(input: {
  catchUpListed: boolean;
  postBanners: boolean;
}): { postCatchUpBanners: boolean; reseed: boolean } {
  if (!input.catchUpListed) return { postCatchUpBanners: false, reseed: false };
  return { postCatchUpBanners: input.postBanners, reseed: true };
}

/** Recent inbox rows that can still become a quit-time banner after a history gap. */
export function mailWatchCatchUpMessageIDs(
  messages: readonly { id?: string; labelIds?: readonly string[] }[],
  skipLabelIds: readonly string[] = [],
): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    const id = message.id?.trim();
    if (!id || seen.has(id)) continue;
    if (shouldSkipLabels(message.labelIds, skipLabelIds)) continue;
    if (!(message.labelIds ?? []).includes("UNREAD")) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}
