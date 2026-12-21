import { editorPlainText } from "./editorSettings.ts";

const STORAGE_KEY = "z8l.scheduledSends";

export type ScheduledSend = {
  messageID: string;
  conversationID: string;
  sendAt: string;
  snippet: string;
  createdConversation?: boolean;
  scheduleId?: string;
  draftId?: string;
  /** The worker gave up sending. Kept (not removed) so the failure stays visible. */
  failure?: string;
};

const PENDING_KEY_STORAGE = "z8l.pendingScheduleKeys";

/**
 * One idempotency key per scheduling attempt, keyed by what is being
 * scheduled. If ingest fails ambiguously and the reader retries the same
 * mail for the same time, the same key goes out and the worker replays the
 * original record instead of scheduling a duplicate. Cleared on success.
 */
export function pendingScheduleKey(fingerprint: string): string {
  let keys: Record<string, string> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PENDING_KEY_STORAGE) ?? "{}");
    if (parsed && typeof parsed === "object") keys = parsed as Record<string, string>;
  } catch {
    keys = {};
  }
  const existing = keys[fingerprint];
  if (typeof existing === "string" && existing) return existing;
  const key = `sched-${crypto.randomUUID()}`;
  keys[fingerprint] = key;
  try {
    localStorage.setItem(PENDING_KEY_STORAGE, JSON.stringify(keys));
  } catch {
    /* The key still covers this attempt; only cross-restart replay is lost. */
  }
  return key;
}

export function clearPendingScheduleKey(fingerprint: string): void {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PENDING_KEY_STORAGE) ?? "{}");
    if (!parsed || typeof parsed !== "object") return;
    const keys = parsed as Record<string, string>;
    if (!(fingerprint in keys)) return;
    delete keys[fingerprint];
    localStorage.setItem(PENDING_KEY_STORAGE, JSON.stringify(keys));
  } catch {
    /* ignore */
  }
}

/** Failure reason from a worker record, or null when it has not failed. */
export function scheduledFailureFromRecord(record: Record<string, unknown> | null): string | null {
  if (!record || record.state !== "failed") return null;
  const failure = record.failure as { reason?: unknown } | undefined;
  return typeof failure?.reason === "string" && failure.reason ? failure.reason : "send_failed";
}

function load(): ScheduledSend[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isRecord);
  } catch {
    return [];
  }
}

function isRecord(value: unknown): value is ScheduledSend {
  if (!value || typeof value !== "object") return false;
  const item = value as ScheduledSend;
  return Boolean(
    item.messageID &&
      item.conversationID &&
      item.sendAt &&
      typeof item.snippet === "string",
  );
}

function persist(next: ScheduledSend[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

let records = load();

export function listScheduledSends(): ScheduledSend[] {
  return records;
}

export function scheduleSnippet(body: string): string {
  return editorPlainText(body).replace(/\s+/g, " ").trim().slice(0, 180).toLowerCase();
}

export function upsertScheduledSend(record: ScheduledSend) {
  const next = records.filter((item) => item.messageID !== record.messageID);
  next.push(record);
  records = next;
  persist(records);
}

export function patchScheduledSend(messageID: string, patch: Partial<ScheduledSend>) {
  const current = records.find((item) => item.messageID === messageID);
  if (!current) return;
  upsertScheduledSend({ ...current, ...patch, messageID });
}

export function removeScheduledSend(messageID: string) {
  const next = records.filter((item) => item.messageID !== messageID);
  if (next.length === records.length) return;
  records = next;
  persist(records);
}

export function scheduledSendForMessage(messageID: string): ScheduledSend | undefined {
  return records.find((item) => item.messageID === messageID);
}

export function messageIsScheduled(message: { scheduledAt?: string }): boolean {
  return Boolean(message.scheduledAt);
}

export function conversationHasScheduled(
  conversationID: string,
  messages: { scheduledAt?: string }[],
): boolean {
  if (messages.some(messageIsScheduled)) return true;
  const now = Date.now();
  return records.some(
    (item) => item.conversationID === conversationID && Date.parse(item.sendAt) > now,
  );
}

export function conversationIsOnlyScheduled(messages: { scheduledAt?: string }[]): boolean {
  return messages.length > 0 && messages.every(messageIsScheduled);
}

export function soonestScheduledAt(
  conversationID: string,
  messages: { scheduledAt?: string }[],
): string | null {
  const times = [
    ...messages.map((item) => item.scheduledAt).filter((item): item is string => Boolean(item)),
    ...records.filter((item) => item.conversationID === conversationID).map((item) => item.sendAt),
  ];
  if (times.length === 0) return null;
  return times.reduce((soonest, item) => (item < soonest ? item : soonest));
}
