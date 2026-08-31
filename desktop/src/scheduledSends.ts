import { editorPlainText } from "./editorSettings";

const STORAGE_KEY = "z8l.scheduledSends";

export type ScheduledSend = {
  messageID: string;
  conversationID: string;
  sendAt: string;
  snippet: string;
  createdConversation?: boolean;
  scheduleId?: string;
  draftId?: string;
};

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

export function messageIsScheduled(message: { scheduledAt?: string; isDraft?: boolean }): boolean {
  return Boolean(message.scheduledAt || message.isDraft);
}

export function conversationHasScheduled(
  conversationID: string,
  messages: { scheduledAt?: string; isDraft?: boolean }[],
): boolean {
  if (messages.some(messageIsScheduled)) return true;
  const now = Date.now();
  return records.some(
    (item) => item.conversationID === conversationID && Date.parse(item.sendAt) > now,
  );
}

export function conversationIsOnlyScheduled(messages: { scheduledAt?: string; isDraft?: boolean }[]): boolean {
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
