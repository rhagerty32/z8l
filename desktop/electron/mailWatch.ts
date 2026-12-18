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
  return skipLabelIds.some((id) => set.has(id));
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
