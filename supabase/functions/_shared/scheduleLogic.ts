/**
 * Review Window + scheduled send rules.
 * KV stores ids and flags only. Message bodies are never written here.
 * A short confirm-page label may travel inside a signed link; it is not stored.
 */

export const KV_PREFIX = "mail:";
/** Separate from mail rows so the cron never treats a key as a send. */
export const IDEM_PREFIX = "idem:";
/** Corrupt schedule rows are moved here, never silently deleted. Cron lists only KV_PREFIX. */
export const CORRUPT_PREFIX = "corrupt:";
export const MAX_ATTEMPTS = 5;
export const PREVIEW_SCAN_WINDOW_MS = 10 * 60 * 1000;
export const UNTIL_APPROVED_TOKEN_MS = 7 * 24 * 60 * 60 * 1000;

export const FORBIDDEN_BODY_KEYS = new Set([
  "raw",
  "body",
  "message",
  "html",
  "text",
  "attachments",
  "subject",
  "to",
  "cc",
  "bcc",
]);

const ALLOWED_KEYS = new Set([
  "draftId",
  "sendAt",
  "refreshToken",
  "kind",
  "state",
  "previewThreadIds",
  "reviewerEmails",
  "sendEarlyVotes",
  "version",
  "senderEmail",
  "untilApproved",
  "quietHours",
  "label",
  "releaseNow",
  "resetVotes",
  "idempotencyKey",
]);

export type ScheduleKind = "send_later" | "review";
export type ScheduleState = "scheduled" | "on_hold" | "failed";
export type ReviewAction = "send_early" | "hold";

export type QuietHours = {
  enabled: boolean;
  /** 0 = Sunday … 6 = Saturday. Allowed sending days. */
  days: number[];
  /** HH:MM, start of the allowed window. */
  start: string;
  /** HH:MM, end of the allowed window (exclusive). */
  end: string;
  timeZone: string;
};

export type ScheduleRecord = {
  draftId: string;
  /** Null when the review waits until every reviewer votes. */
  sendAt: number | null;
  refreshToken: string;
  attempts: number;
  kind?: ScheduleKind;
  state?: ScheduleState;
  previewThreadIds?: string[];
  reviewerEmails?: string[];
  sendEarlyVotes?: string[];
  version?: number;
  senderEmail?: string;
  /** Google account that created the row. Client calls must be this account. Cron does not check it. */
  ownerEmail?: string;
  untilApproved?: boolean;
  quietHours?: QuietHours;
  usedTokens?: string[];
  quietDeferred?: boolean;
  /** Set when sending gave up. The record is kept so the app can surface it; cron skips it. */
  failure?: { reason: string; at: number; status?: number };
};

export type PublicSchedule = Omit<ScheduleRecord, "refreshToken" | "usedTokens">;

export type TokenPayload = {
  id: string;
  email: string;
  action: ReviewAction;
  version: number;
  exp: number;
  jti: string;
  label?: string;
};

export interface KvListPage {
  keys: { name: string }[];
  list_complete: boolean;
  cursor?: string;
}

export interface Kv {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts: { prefix?: string; cursor?: string }): Promise<KvListPage>;
}

export type ThreadMessage = { from: string; text: string };

export type GmailPorts = {
  refresh(refreshToken: string): Promise<string>;
  sendDraft(accessToken: string, draftId: string): Promise<{ ok: boolean; status: number }>;
  readThread(accessToken: string, threadId: string): Promise<ThreadMessage[]>;
  notify(accessToken: string, to: string, subject: string, body: string): Promise<void>;
};

export type WorkerCtx = {
  kv: Kv;
  now: () => number;
  /** Cron only. Client routes ignore this and require a verified Google account. */
  ingestKey: string;
  linkSecret: string;
  gmail: GmailPorts;
  /** Google access token to the z8l account that is calling. */
  verifyUser(token: string): Promise<{ email: string }>;
};

type Parsed =
  | { ok: true; record: ScheduleRecord; label?: string; idempotencyKey?: string }
  | { ok: false; error: string };

export function parseSendAt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 1e12 ? Math.floor(value) : Math.floor(value * 1000);
  }
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) return null;
    return ms;
  }
  return null;
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

/** Client key for one draft and one review version. Ids only, never message content. */
export function parseIdempotencyKey(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return null;
  const key = value.trim();
  if (!/^[A-Za-z0-9:_-]{8,200}$/.test(key)) return null;
  return key;
}

export function idempotencyIndexKey(key: string): string {
  return `${IDEM_PREFIX}${key}`;
}

function asEmailList(value: unknown, max = 32): string[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length > max) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const email = normalizeEmail(item);
    if (!email.includes("@") || email.length > 320) return null;
    if (!out.includes(email)) out.push(email);
  }
  return out;
}

function asIdList(value: unknown, max = 32): string[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length > max) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const id = item.trim();
    if (!id || id.length > 200) return null;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

function parseQuietHours(value: unknown): QuietHours | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.enabled !== "boolean") return null;
  if (!Array.isArray(raw.days) || raw.days.length > 7) return null;
  const days: number[] = [];
  for (const day of raw.days) {
    if (typeof day !== "number" || day < 0 || day > 6 || !Number.isInteger(day)) return null;
    if (!days.includes(day)) days.push(day);
  }
  if (typeof raw.start !== "string" || !/^\d{2}:\d{2}$/.test(raw.start)) return null;
  if (typeof raw.end !== "string" || !/^\d{2}:\d{2}$/.test(raw.end)) return null;
  if (typeof raw.timeZone !== "string" || !raw.timeZone.trim() || raw.timeZone.length > 80) return null;
  return {
    enabled: raw.enabled,
    days,
    start: raw.start,
    end: raw.end,
    timeZone: raw.timeZone.trim(),
  };
}

function rejectUnknown(body: Record<string, unknown>): string | null {
  for (const key of Object.keys(body)) {
    if (FORBIDDEN_BODY_KEYS.has(key)) return "Message content must not be sent to the scheduler";
    if (!ALLOWED_KEYS.has(key)) return `Unknown field “${key}”`;
  }
  return null;
}

export function parseScheduleBody(body: unknown, now: number): Parsed {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Invalid body" };
  }
  const raw = body as Record<string, unknown>;
  const unknown = rejectUnknown(raw);
  if (unknown) return { ok: false, error: unknown };

  const draftId = typeof raw.draftId === "string" ? raw.draftId.trim() : "";
  const refreshToken = typeof raw.refreshToken === "string" ? raw.refreshToken.trim() : "";
  if (!draftId) return { ok: false, error: "draftId is required" };
  if (!refreshToken) return { ok: false, error: "refreshToken is required" };

  const kind: ScheduleKind = raw.kind === "review" ? "review" : "send_later";
  const untilApproved = raw.untilApproved === true && kind === "review";
  let sendAt: number | null = null;
  if (raw.sendAt !== undefined && raw.sendAt !== null) {
    sendAt = parseSendAt(raw.sendAt);
    if (sendAt === null) return { ok: false, error: "sendAt must be an ISO string or unix ms" };
    if (sendAt <= now) return { ok: false, error: "sendAt must be in the future" };
  } else if (!untilApproved) {
    return { ok: false, error: "sendAt must be an ISO string or unix ms" };
  }

  const record: ScheduleRecord = { draftId, sendAt, refreshToken, attempts: 0, kind };
  // Plain sends carry the sender too, so a failure can be mailed back to them.
  if (typeof raw.senderEmail === "string" && raw.senderEmail.includes("@")) {
    record.senderEmail = normalizeEmail(raw.senderEmail);
  }
  if (kind === "review") {
    const reviewers = asEmailList(raw.reviewerEmails);
    if (!reviewers || reviewers.length === 0) return { ok: false, error: "reviewerEmails is required" };
    record.reviewerEmails = reviewers;
    record.version = typeof raw.version === "number" && raw.version >= 1 ? Math.floor(raw.version) : 1;
    record.state = raw.state === "on_hold" ? "on_hold" : "scheduled";
    record.untilApproved = untilApproved;
    record.sendEarlyVotes = [];
    if (typeof raw.senderEmail === "string" && raw.senderEmail.includes("@")) {
      record.senderEmail = normalizeEmail(raw.senderEmail);
    }
    if (raw.previewThreadIds !== undefined) {
      const ids = asIdList(raw.previewThreadIds);
      if (!ids) return { ok: false, error: "previewThreadIds must be ids" };
      record.previewThreadIds = ids;
    }
    if (raw.quietHours !== undefined) {
      const quiet = parseQuietHours(raw.quietHours);
      if (!quiet) return { ok: false, error: "quietHours is invalid" };
      record.quietHours = quiet;
    }
  }

  let label: string | undefined;
  if (typeof raw.label === "string") {
    const trimmed = raw.label.replace(/[\r\n]+/g, " ").trim().slice(0, 140);
    if (trimmed) label = trimmed;
  }
  const idempotencyKey = parseIdempotencyKey(raw.idempotencyKey);
  if (idempotencyKey === null) return { ok: false, error: "idempotencyKey is invalid" };
  return { ok: true, record, label, idempotencyKey };
}

export function publicSchedule(record: ScheduleRecord): PublicSchedule {
  const { refreshToken: _token, usedTokens: _used, ...rest } = record;
  return rest;
}

export function recordKey(id: string): string {
  return `${KV_PREFIX}${id}`;
}

export async function readRecord(kv: Kv, id: string): Promise<ScheduleRecord | null> {
  const raw = await kv.get(recordKey(id));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ScheduleRecord;
    if (!parsed || typeof parsed.draftId !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeRecord(kv: Kv, id: string, record: ScheduleRecord): Promise<void> {
  await kv.put(recordKey(id), JSON.stringify(record));
}

export function classifyReply(text: string): ReviewAction | "concern" | null {
  const line = firstContentLine(text);
  if (!line) return null;
  const normalized = line.toLowerCase().replace(/[.!]+$/g, "").trim();
  if (normalized === "hold") return "hold";
  if (normalized === "send" || normalized === "send early") return "send_early";
  return "concern";
}

export function firstContentLine(text: string): string {
  const stripped = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  for (const line of stripped.split("\n")) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return "";
}

export function signalsFromThread(
  messages: ThreadMessage[],
  senderEmail: string | undefined,
  reviewerEmails: string[],
): { holdBy: string | null; votes: string[] } {
  const sender = senderEmail ? normalizeEmail(senderEmail) : "";
  const reviewers = new Set(reviewerEmails.map(normalizeEmail));
  let holdBy: string | null = null;
  const votes = new Set<string>();
  for (const message of messages) {
    const from = emailFromHeader(message.from);
    if (!from || (sender && from === sender)) continue;
    const intent = classifyReply(message.text);
    if (intent === "hold") holdBy = from;
    if (intent === "send_early" && reviewers.has(from)) votes.add(from);
  }
  return { holdBy, votes: [...votes] };
}

export function emailFromHeader(value: string): string {
  const match = value.match(/<([^>]+)>/);
  const raw = (match?.[1] ?? value).trim();
  return normalizeEmail(raw);
}

export function isUnanimous(record: ScheduleRecord): boolean {
  const reviewers = record.reviewerEmails ?? [];
  if (reviewers.length === 0) return false;
  const votes = new Set((record.sendEarlyVotes ?? []).map(normalizeEmail));
  return reviewers.every((email) => votes.has(normalizeEmail(email)));
}

export function minutesOfDay(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function zoneParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
} {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const bag: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour: Number(bag.hour),
    minute: Number(bag.minute),
    weekday: WEEKDAY_INDEX[bag.weekday] ?? 0,
  };
}

function zoneOffsetMs(date: Date, timeZone: string): number {
  const parts = zoneParts(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return asUtc - Math.floor(date.getTime() / 60000) * 60000;
}

export function zonedDateTime(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const once = new Date(guess - zoneOffsetMs(new Date(guess), timeZone));
  return new Date(guess - zoneOffsetMs(once, timeZone));
}

/** True when sending is allowed. Quiet hours are the times outside this window. */
export function withinSendingHours(date: Date, quiet: QuietHours | undefined): boolean {
  if (!quiet?.enabled) return true;
  const start = minutesOfDay(quiet.start);
  const end = minutesOfDay(quiet.end);
  if (start === null || end === null) return true;
  let parts: ReturnType<typeof zoneParts>;
  try {
    parts = zoneParts(date, quiet.timeZone);
  } catch {
    return true;
  }
  if (!quiet.days.includes(parts.weekday)) return false;
  const minute = parts.hour * 60 + parts.minute;
  if (end > start) return minute >= start && minute < end;
  return minute >= start || minute < end;
}

export function nextAllowedSend(from: Date, quiet: QuietHours): Date {
  if (withinSendingHours(from, quiet)) return from;
  const start = minutesOfDay(quiet.start) ?? 8 * 60;
  const hour = Math.floor(start / 60);
  const minute = start % 60;
  for (let add = 0; add <= 8; add += 1) {
    const probe = new Date(from.getTime() + add * 24 * 60 * 60 * 1000);
    let parts: ReturnType<typeof zoneParts>;
    try {
      parts = zoneParts(probe, quiet.timeZone);
    } catch {
      return from;
    }
    if (!quiet.days.includes(parts.weekday)) continue;
    const candidate = zonedDateTime(quiet.timeZone, parts.year, parts.month, parts.day, hour, minute);
    if (candidate.getTime() > from.getTime()) return candidate;
  }
  return new Date(from.getTime() + 24 * 60 * 60 * 1000);
}

export function shouldReadPreview(record: ScheduleRecord, now: number): boolean {
  if (record.kind !== "review") return false;
  if (!record.previewThreadIds?.length) return false;
  if (record.untilApproved || record.sendAt == null) return true;
  return record.sendAt - now <= PREVIEW_SCAN_WINDOW_MS;
}

export type ActionResult = {
  record: ScheduleRecord;
  sendNow: boolean;
  held: boolean;
  deferredQuiet: boolean;
  ignored: string | null;
};

export function applyReviewerAction(
  record: ScheduleRecord,
  action: ReviewAction,
  email: string,
  version: number,
  now: number,
): ActionResult {
  const next: ScheduleRecord = {
    ...record,
    reviewerEmails: [...(record.reviewerEmails ?? [])],
    sendEarlyVotes: [...(record.sendEarlyVotes ?? [])],
    usedTokens: [...(record.usedTokens ?? [])],
  };
  const currentVersion = next.version ?? 1;
  if (version !== currentVersion) {
    return { record: next, sendNow: false, held: false, deferredQuiet: false, ignored: "stale_version" };
  }
  const who = normalizeEmail(email);
  const allowed = (next.reviewerEmails ?? []).some((item) => normalizeEmail(item) === who);
  if (!allowed) {
    return { record: next, sendNow: false, held: false, deferredQuiet: false, ignored: "not_reviewer" };
  }
  if (action === "hold") {
    next.state = "on_hold";
    return { record: next, sendNow: false, held: true, deferredQuiet: false, ignored: null };
  }
  if (!next.sendEarlyVotes!.some((item) => normalizeEmail(item) === who)) {
    next.sendEarlyVotes!.push(who);
  }
  return finishVotes(next, now);
}

function finishVotes(record: ScheduleRecord, now: number): ActionResult {
  if (record.state === "on_hold") {
    return { record, sendNow: false, held: true, deferredQuiet: false, ignored: null };
  }
  if (!isUnanimous(record)) {
    return { record, sendNow: false, held: false, deferredQuiet: false, ignored: null };
  }
  if (record.quietHours && !withinSendingHours(new Date(now), record.quietHours)) {
    const moved = nextAllowedSend(new Date(now), record.quietHours);
    record.sendAt = moved.getTime();
    record.untilApproved = false;
    record.quietDeferred = true;
    record.state = "scheduled";
    return { record, sendNow: false, held: false, deferredQuiet: true, ignored: null };
  }
  return { record, sendNow: true, held: false, deferredQuiet: false, ignored: null };
}

export function mergeThreadSignals(record: ScheduleRecord, messages: ThreadMessage[], now: number): ActionResult {
  const signals = signalsFromThread(messages, record.senderEmail, record.reviewerEmails ?? []);
  const wasHold = record.state === "on_hold";
  const next: ScheduleRecord = {
    ...record,
    sendEarlyVotes: [...(record.sendEarlyVotes ?? [])],
    state: record.state ?? "scheduled",
  };
  if (signals.holdBy) next.state = "on_hold";
  for (const vote of signals.votes) {
    if (!next.sendEarlyVotes!.some((item) => normalizeEmail(item) === vote)) {
      next.sendEarlyVotes!.push(vote);
    }
  }
  if (next.state === "on_hold") {
    return { record: next, sendNow: false, held: !wasHold, deferredQuiet: false, ignored: null };
  }
  return finishVotes(next, now);
}

export function applyPatch(record: ScheduleRecord, body: unknown, now: number): ActionResult & { error?: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { record, sendNow: false, held: false, deferredQuiet: false, ignored: null, error: "Invalid body" };
  }
  const raw = body as Record<string, unknown>;
  const unknown = rejectUnknown(raw);
  if (unknown) {
    return { record, sendNow: false, held: false, deferredQuiet: false, ignored: null, error: unknown };
  }
  const next: ScheduleRecord = {
    ...record,
    reviewerEmails: record.reviewerEmails ? [...record.reviewerEmails] : undefined,
    sendEarlyVotes: record.sendEarlyVotes ? [...record.sendEarlyVotes] : undefined,
    previewThreadIds: record.previewThreadIds ? [...record.previewThreadIds] : undefined,
    usedTokens: record.usedTokens ? [...record.usedTokens] : undefined,
  };

  if (raw.sendAt === null) {
    next.sendAt = null;
    next.untilApproved = true;
  } else if (raw.sendAt !== undefined) {
    const sendAt = parseSendAt(raw.sendAt);
    if (sendAt === null) {
      return { record, sendNow: false, held: false, deferredQuiet: false, ignored: null, error: "sendAt must be an ISO string or unix ms" };
    }
    next.sendAt = sendAt;
    next.untilApproved = false;
    next.quietDeferred = false;
  }
  if (raw.state === "on_hold" || raw.state === "scheduled") next.state = raw.state;
  // Rescheduling a failed send is the retry path: clear the failure so cron
  // picks it up again with a fresh attempt budget.
  if (record.state === "failed" && (next.state === "scheduled" || raw.sendAt !== undefined || raw.releaseNow === true)) {
    next.failure = undefined;
    next.attempts = 0;
    if (next.state === "failed") next.state = "scheduled";
  }
  if (raw.previewThreadIds !== undefined) {
    const ids = asIdList(raw.previewThreadIds);
    if (!ids) {
      return { record, sendNow: false, held: false, deferredQuiet: false, ignored: null, error: "previewThreadIds must be ids" };
    }
    next.previewThreadIds = ids;
  }
  if (raw.reviewerEmails !== undefined) {
    const emails = asEmailList(raw.reviewerEmails);
    if (!emails) {
      return { record, sendNow: false, held: false, deferredQuiet: false, ignored: null, error: "reviewerEmails must be emails" };
    }
    if (emails.length === 0 && next.kind === "review") {
      if (next.sendAt == null) {
        return {
          record,
          sendNow: false,
          held: false,
          deferredQuiet: false,
          ignored: null,
          error: "A send time is required to drop the last reviewer",
        };
      }
      next.kind = "send_later";
      next.reviewerEmails = undefined;
      next.sendEarlyVotes = undefined;
      next.previewThreadIds = undefined;
      next.untilApproved = false;
      next.version = undefined;
      next.senderEmail = undefined;
      next.usedTokens = [];
      next.state = "scheduled";
      next.quietDeferred = false;
    } else {
      next.reviewerEmails = emails;
      next.sendEarlyVotes = (next.sendEarlyVotes ?? []).filter((vote) =>
        emails.some((email) => normalizeEmail(email) === normalizeEmail(vote)),
      );
    }
  }
  if (raw.sendEarlyVotes !== undefined) {
    const votes = asEmailList(raw.sendEarlyVotes);
    if (!votes) {
      return { record, sendNow: false, held: false, deferredQuiet: false, ignored: null, error: "sendEarlyVotes must be emails" };
    }
    const allowed = new Set((next.reviewerEmails ?? []).map(normalizeEmail));
    next.sendEarlyVotes = votes.filter((vote) => allowed.has(normalizeEmail(vote)));
  }
  if (raw.senderEmail !== undefined && typeof raw.senderEmail === "string" && raw.senderEmail.includes("@")) {
    next.senderEmail = normalizeEmail(raw.senderEmail);
  }
  if (raw.quietHours !== undefined) {
    const quiet = parseQuietHours(raw.quietHours);
    if (!quiet) {
      return { record, sendNow: false, held: false, deferredQuiet: false, ignored: null, error: "quietHours is invalid" };
    }
    next.quietHours = quiet;
  }
  if (typeof raw.version === "number" && raw.version >= 1) {
    const version = Math.floor(raw.version);
    if (version !== (next.version ?? 1)) {
      next.version = version;
      next.sendEarlyVotes = [];
      next.usedTokens = [];
      next.state = next.state === "on_hold" ? "on_hold" : "scheduled";
    } else {
      next.version = version;
    }
  }
  if (raw.resetVotes === true) {
    next.sendEarlyVotes = [];
    next.usedTokens = [];
  }
  if (raw.releaseNow === true) {
    next.state = "scheduled";
    next.untilApproved = false;
    return { record: next, sendNow: true, held: false, deferredQuiet: false, ignored: null };
  }
  if (next.kind === "review" && next.state !== "on_hold") return { ...finishVotes(next, now) };
  return { record: next, sendNow: false, held: next.state === "on_hold", deferredQuiet: false, ignored: null };
}

function bytesToBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlToBytes(value: string): Uint8Array {
  const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
  const b64 = value.replaceAll("-", "+").replaceAll("_", "/") + pad;
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signToken(secret: string, payload: TokenPayload): Promise<string> {
  const json = JSON.stringify(payload);
  const body = bytesToBase64Url(new TextEncoder().encode(json));
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  return `${body}.${bytesToBase64Url(sig)}`;
}

export async function verifyToken(
  secret: string,
  token: string,
  now: number,
): Promise<{ ok: true; payload: TokenPayload } | { ok: false; error: string }> {
  const trimmed = token.trim();
  const dot = trimmed.lastIndexOf(".");
  if (dot <= 0) return { ok: false, error: "bad_token" };
  const body = trimmed.slice(0, dot);
  const sig = trimmed.slice(dot + 1);
  if (!secret.trim()) return { ok: false, error: "unconfigured" };
  const key = await hmacKey(secret);
  let valid = false;
  try {
    // Invalid base64url makes atob throw; a bad signature length can throw from verify.
    valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlToBytes(sig) as BufferSource,
      new TextEncoder().encode(body),
    );
  } catch {
    return { ok: false, error: "bad_token" };
  }
  if (!valid) return { ok: false, error: "bad_token" };
  let payload: TokenPayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(body))) as TokenPayload;
  } catch {
    return { ok: false, error: "bad_token" };
  }
  if (!payload.id || !payload.email || !payload.jti || (payload.action !== "send_early" && payload.action !== "hold")) {
    return { ok: false, error: "bad_token" };
  }
  if (!Number.isFinite(payload.exp) || payload.exp < now) return { ok: false, error: "expired" };
  return { ok: true, payload };
}

export function tokenExpiry(record: ScheduleRecord, now: number): number {
  if (record.sendAt && record.sendAt > now) return record.sendAt;
  return now + UNTIL_APPROVED_TOKEN_MS;
}

export async function mintActionLinks(
  secret: string,
  id: string,
  record: ScheduleRecord,
  label: string | undefined,
  now: number,
): Promise<{ email: string; sendEarly: string; hold: string }[]> {
  if (!secret.trim() || record.kind !== "review") return [];
  const exp = tokenExpiry(record, now);
  const version = record.version ?? 1;
  const links = [];
  for (const email of record.reviewerEmails ?? []) {
    const sendPayload: TokenPayload = {
      id,
      email,
      action: "send_early",
      version,
      exp,
      jti: crypto.randomUUID(),
      label,
    };
    const holdPayload: TokenPayload = { ...sendPayload, action: "hold", jti: crypto.randomUUID() };
    const sendEarly = await signToken(secret, sendPayload);
    const hold = await signToken(secret, holdPayload);
    links.push({ email, sendEarly, hold });
  }
  return links;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function confirmPage(args: {
  title: string;
  detail: string;
  actionLabel: string;
  tokenPath: string;
  note?: string;
}): string {
  const note = args.note ? `<p class="note">${escapeHtml(args.note)}</p>` : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>${escapeHtml(args.title)}</title>
  <style>
    :root { color-scheme: light dark; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f4f4f5; color: #18181b;
      font: 14px/1.45 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    main { width: min(420px, calc(100% - 32px)); padding: 22px 22px 18px; background: #fff; border: 1px solid #e4e4e7; border-radius: 12px; }
    .kicker { margin: 0 0 6px; font-size: 12px; letter-spacing: 0.04em; text-transform: uppercase; color: #71717a; }
    h1 { margin: 0 0 8px; font-size: 20px; letter-spacing: -0.02em; }
    p { margin: 0; color: #3f3f46; }
    form { margin-top: 16px; }
    button { appearance: none; border: 0; background: #18181b; color: #fff; border-radius: 8px; padding: 8px 14px; font: inherit; cursor: pointer; }
    button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
    .note { margin-top: 12px; color: #71717a; font-size: 12px; }
    @media (prefers-color-scheme: dark) {
      body { background: #09090b; color: #fafafa; }
      main { background: #18181b; border-color: #27272a; }
      p { color: #d4d4d8; }
      button { background: #fafafa; color: #18181b; }
    }
  </style>
</head>
<body>
  <main>
    <p class="kicker">Review</p>
    <h1>${escapeHtml(args.title)}</h1>
    <p>${escapeHtml(args.detail)}</p>
    <form method="post" action="${escapeHtml(args.tokenPath)}">
      <button type="submit" autofocus>${escapeHtml(args.actionLabel)}</button>
    </form>
    ${note}
  </main>
</body>
</html>`;
}

export function donePage(title: string, detail: string): string {
  return confirmPage({
    title,
    detail,
    actionLabel: "Done",
    tokenPath: "",
    note: "You can close this page.",
  }).replace(/<form method="post" action="">[\s\S]*?<\/form>/, "");
}

function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorStatus(error: unknown): number {
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status: unknown }).status;
    if (typeof status === "number" && status >= 400 && status <= 599) return status;
  }
  return 401;
}

/** The signed-in Google account. The shared ingest key is not accepted here. */
async function requireCaller(request: Request, ctx: WorkerCtx): Promise<{ email: string } | Response> {
  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization")?.trim() ?? "");
  if (!match) return json({ error: "Unauthorized" }, 401);
  try {
    const user = await ctx.verifyUser(match[1]);
    const email = normalizeEmail(user.email);
    if (!email.includes("@")) return json({ error: "Unauthorized" }, 401);
    return { email };
  } catch (error) {
    const status = errorStatus(error);
    return json({ error: status === 503 ? "Could not verify the Google account." : "Unauthorized" }, status === 503 ? 503 : 401);
  }
}

function ownerOf(record: ScheduleRecord): string {
  return normalizeEmail(record.ownerEmail || record.senderEmail || "");
}

function owns(record: ScheduleRecord, email: string): boolean {
  const owner = ownerOf(record);
  return Boolean(owner) && owner === email;
}

export async function route(request: Request, ctx: WorkerCtx): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "POST" && url.pathname === "/schedule") return handleSchedule(request, ctx);
  if (url.pathname.startsWith("/schedule/")) {
    const id = decodeURIComponent(url.pathname.slice("/schedule/".length));
    if (request.method === "GET") return handleGet(request, ctx, id);
    if (request.method === "PATCH") return handlePatch(request, ctx, id);
    if (request.method === "DELETE") return handleCancel(request, ctx, id);
  }
  if (url.pathname.startsWith("/r/")) {
    const token = decodeURIComponent(url.pathname.slice("/r/".length));
    if (request.method === "GET" || request.method === "POST") return handleReviewLink(request, ctx, token);
  }
  return json({ error: "Not found" }, 404);
}

async function scheduleBody(
  ctx: WorkerCtx,
  id: string,
  record: ScheduleRecord,
  label: string | undefined,
  replay: boolean,
): Promise<Record<string, unknown>> {
  const actionLinks = await mintActionLinks(ctx.linkSecret, id, record, label, ctx.now());
  return {
    id,
    draftId: record.draftId,
    sendAt: record.sendAt ? new Date(record.sendAt).toISOString() : null,
    replay,
    actionLinks: actionLinks.map((link) => ({
      email: link.email,
      sendEarly: `/r/${link.sendEarly}`,
      hold: `/r/${link.hold}`,
    })),
  };
}

async function existingForKey(ctx: WorkerCtx, key: string): Promise<{ id: string; record: ScheduleRecord } | null> {
  const id = (await ctx.kv.get(idempotencyIndexKey(key)))?.trim();
  if (!id) return null;
  const record = await readRecord(ctx.kv, id);
  if (!record) return null;
  return { id, record };
}

async function handleSchedule(request: Request, ctx: WorkerCtx): Promise<Response> {
  const caller = await requireCaller(request, ctx);
  if (caller instanceof Response) return caller;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const claimedKey = body && typeof body === "object" ? parseIdempotencyKey((body as { idempotencyKey?: unknown }).idempotencyKey) : undefined;
  if (claimedKey === null) return json({ error: "idempotencyKey is invalid" }, 400);
  const labelHint =
    body && typeof body === "object" && typeof (body as { label?: unknown }).label === "string"
      ? (body as { label: string }).label
      : undefined;
  if (claimedKey) {
    const existing = await existingForKey(ctx, claimedKey);
    if (existing) {
      if (!owns(existing.record, caller.email)) return json({ error: "Not found" }, 404);
      return json(await scheduleBody(ctx, existing.id, existing.record, labelHint, true), 200);
    }
  }
  const parsed = parseScheduleBody(body, ctx.now());
  if (!parsed.ok) return json({ error: parsed.error }, 400);
  if (parsed.record.senderEmail && parsed.record.senderEmail !== caller.email) {
    return json({ error: "senderEmail does not match the signed-in account" }, 403);
  }
  parsed.record.ownerEmail = caller.email;
  let id: string = crypto.randomUUID();
  if (parsed.idempotencyKey) {
    const index = idempotencyIndexKey(parsed.idempotencyKey);
    const prior = (await ctx.kv.get(index))?.trim();
    if (prior) {
      const priorRecord = await readRecord(ctx.kv, prior);
      if (priorRecord) {
        if (!owns(priorRecord, caller.email)) return json({ error: "Not found" }, 404);
        return json(await scheduleBody(ctx, prior, priorRecord, parsed.label, true), 200);
      }
      id = prior;
    } else {
      await ctx.kv.put(index, id);
      const winner = (await ctx.kv.get(index))?.trim();
      if (winner && winner !== id) {
        const winnerRecord = await readRecord(ctx.kv, winner);
        if (winnerRecord) {
          if (!owns(winnerRecord, caller.email)) return json({ error: "Not found" }, 404);
          return json(await scheduleBody(ctx, winner, winnerRecord, parsed.label, true), 200);
        }
        id = winner;
      }
    }
  }
  await writeRecord(ctx.kv, id, parsed.record);
  return json(await scheduleBody(ctx, id, parsed.record, parsed.label, false), 201);
}

async function handleGet(request: Request, ctx: WorkerCtx, id: string): Promise<Response> {
  const caller = await requireCaller(request, ctx);
  if (caller instanceof Response) return caller;
  const record = await readRecord(ctx.kv, id.trim());
  if (!record || !owns(record, caller.email)) return json({ error: "Not found" }, 404);
  return json({ id: id.trim(), ...publicSchedule(record) });
}

async function handlePatch(request: Request, ctx: WorkerCtx, id: string): Promise<Response> {
  const caller = await requireCaller(request, ctx);
  if (caller instanceof Response) return caller;
  const trimmed = id.trim();
  const current = await readRecord(ctx.kv, trimmed);
  if (!current || !owns(current, caller.email)) return json({ error: "Not found" }, 404);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const applied = applyPatch(current, body, ctx.now());
  if (applied.error) return json({ error: applied.error }, 400);
  const label = typeof (body as { label?: unknown }).label === "string" ? (body as { label: string }).label : undefined;
  if (applied.sendNow) {
    const sent = await sendRecord(ctx, trimmed, applied.record);
    if (sent.ok) return json({ id: trimmed, sent: true });
    applied.record.sendAt = ctx.now();
    applied.record.state = "scheduled";
    await writeRecord(ctx.kv, trimmed, applied.record);
    return json({ id: trimmed, sent: false, sendAt: new Date(ctx.now()).toISOString(), error: sent.error }, 202);
  }
  await writeRecord(ctx.kv, trimmed, applied.record);
  const actionLinks = await mintActionLinks(ctx.linkSecret, trimmed, applied.record, label, ctx.now());
  return json({
    id: trimmed,
    ...publicSchedule(applied.record),
    sent: false,
    actionLinks: actionLinks.map((link) => ({
      email: link.email,
      sendEarly: `/r/${link.sendEarly}`,
      hold: `/r/${link.hold}`,
    })),
  });
}

async function handleCancel(request: Request, ctx: WorkerCtx, id: string): Promise<Response> {
  const caller = await requireCaller(request, ctx);
  if (caller instanceof Response) return caller;
  const existing = await readRecord(ctx.kv, id.trim());
  if (!existing || !owns(existing, caller.email)) return json({ error: "Not found" }, 404);
  const trimmed = id.trim();
  if (!trimmed) return json({ error: "Missing schedule id" }, 400);
  await ctx.kv.delete(recordKey(trimmed));
  return json({ ok: true });
}

export async function handleReviewLink(request: Request, ctx: WorkerCtx, token: string): Promise<Response> {
  const now = ctx.now();
  const verified = await verifyToken(ctx.linkSecret, token, now);
  const path = `/r/${encodeURIComponent(token)}`;
  if (!verified.ok) {
    const detail = verified.error === "expired" ? "This link has expired." : "This link is not valid.";
    return html(donePage("Link unavailable", detail), verified.error === "expired" ? 410 : 400);
  }
  const payload = verified.payload;
  const record = await readRecord(ctx.kv, payload.id);
  if (!record) return html(donePage("Already sent", "This review is no longer waiting."), 404);
  const label = payload.label?.trim() || "this email";
  const actionTitle = payload.action === "hold" ? "Hold" : "Send early";
  if ((record.usedTokens ?? []).includes(payload.jti)) {
    return html(donePage("Already recorded", voteProgress(record)), 200);
  }
  if ((record.version ?? 1) !== payload.version) {
    return html(donePage("Out of date", "A newer preview went out. Use the link in that email."), 409);
  }
  if (request.method === "GET") {
    return html(
      confirmPage({
        title: `${actionTitle}: ${label}`,
        detail: "Confirm",
        actionLabel: "Confirm",
        tokenPath: path,
        note: "Opening this page does not vote. Press Enter to confirm.",
      }),
    );
  }
  const before = JSON.stringify(publicSchedule(record));
  const applied = applyReviewerAction(record, payload.action, payload.email, payload.version, now);
  applied.record.usedTokens = [...(applied.record.usedTokens ?? []), payload.jti];
  if (applied.ignored) {
    await writeRecord(ctx.kv, payload.id, applied.record);
    return html(donePage("Not recorded", "This link does not match the current review."), 409);
  }
  if (applied.held && applied.record.senderEmail) {
    void notifyHold(ctx, applied.record).catch(() => undefined);
  }
  if (applied.sendNow) {
    const sent = await sendRecord(ctx, payload.id, applied.record);
    if (!sent.ok) {
      applied.record.sendAt = now;
      applied.record.state = "scheduled";
      await writeRecord(ctx.kv, payload.id, applied.record);
      return html(donePage("Send queued", "The last vote is in. The email will send on the next pass."), 202);
    }
    return html(donePage("Sent", "Everyone voted send early. The email went out."));
  }
  await writeRecord(ctx.kv, payload.id, applied.record);
  if (JSON.stringify(publicSchedule(applied.record)) === before && !applied.held) {
    return html(donePage("Already recorded", voteProgress(applied.record)));
  }
  if (applied.deferredQuiet && applied.record.sendAt) {
    return html(
      donePage(
        "Moved for quiet hours",
        `Everyone voted, so this sends at the next allowed time.`,
      ),
    );
  }
  if (applied.record.state === "on_hold") {
    return html(donePage("On hold", "The email will not send until the sender approves it."));
  }
  return html(donePage("Recorded", voteProgress(applied.record)));
}

function voteProgress(record: ScheduleRecord): string {
  const votes = record.sendEarlyVotes?.length ?? 0;
  const total = record.reviewerEmails?.length ?? 0;
  if (!total) return "Recorded.";
  return `${votes} of ${total} have voted.`;
}

async function notifyHold(ctx: WorkerCtx, record: ScheduleRecord): Promise<void> {
  if (!record.senderEmail) return;
  const access = await ctx.gmail.refresh(record.refreshToken);
  await ctx.gmail.notify(
    access,
    record.senderEmail,
    "Review hold",
    "A reviewer held a scheduled email. It will not send until you approve it.",
  );
}

export async function processDue(ctx: WorkerCtx): Promise<void> {
  const now = ctx.now();
  let cursor: string | undefined;
  do {
    const page = await ctx.kv.list({ prefix: KV_PREFIX, cursor });
    for (const key of page.keys) {
      if (!key.name.startsWith(KV_PREFIX)) continue;
      const raw = await ctx.kv.get(key.name);
      if (!raw) continue;
      const id = key.name.slice(KV_PREFIX.length);
      let record: ScheduleRecord;
      try {
        record = JSON.parse(raw) as ScheduleRecord;
        if (!record || typeof record.draftId !== "string" || typeof record.refreshToken !== "string") {
          throw new Error("schedule record is missing draftId/refreshToken");
        }
      } catch (error) {
        // Never silently delete a schedule: quarantine the raw row where a
        // human can find it. There is no trustworthy sender to notify.
        console.error(`[z8l] corrupt schedule record ${id} quarantined:`, error);
        await ctx.kv.put(`${CORRUPT_PREFIX}${id}`, raw);
        await ctx.kv.delete(key.name);
        continue;
      }
      await advanceRecord(ctx, id, record, now);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
}

async function advanceRecord(ctx: WorkerCtx, id: string, record: ScheduleRecord, now: number): Promise<void> {
  if (record.state === "failed") return;
  let current = record;
  if (shouldReadPreview(current, now)) {
    const scanned = await scanPreview(ctx, current, now);
    current = scanned.record;
    if (scanned.sendNow) {
      const sent = await sendRecord(ctx, id, current);
      if (!sent.ok) {
        current.sendAt = now;
        current.state = "scheduled";
        await writeRecord(ctx.kv, id, current);
      }
      return;
    }
    await writeRecord(ctx.kv, id, current);
  }
  if (current.state === "on_hold") return;
  if (!current.sendAt || current.sendAt > now) return;
  const fresh = (await readRecord(ctx.kv, id)) ?? current;
  if (fresh.state === "on_hold") return;
  if (fresh.kind === "review" && fresh.previewThreadIds?.length) {
    const scanned = await scanPreview(ctx, fresh, now);
    if (scanned.record.state === "on_hold") {
      await writeRecord(ctx.kv, id, scanned.record);
      return;
    }
    if (scanned.deferredQuiet) {
      await writeRecord(ctx.kv, id, scanned.record);
      return;
    }
    await sendRecord(ctx, id, scanned.record);
    return;
  }
  await sendRecord(ctx, id, fresh);
}

async function scanPreview(ctx: WorkerCtx, record: ScheduleRecord, now: number): Promise<ActionResult> {
  let merged = record;
  let result: ActionResult = { record, sendNow: false, held: false, deferredQuiet: false, ignored: null };
  try {
    const access = await ctx.gmail.refresh(record.refreshToken);
    for (const threadId of record.previewThreadIds ?? []) {
      const messages = await ctx.gmail.readThread(access, threadId);
      result = mergeThreadSignals(merged, messages, now);
      merged = result.record;
    }
  } catch {
    return { record, sendNow: false, held: false, deferredQuiet: false, ignored: "scan_failed" };
  }
  if (result.held && record.state !== "on_hold" && result.record.senderEmail) {
    void notifyHold(ctx, result.record).catch(() => undefined);
  }
  return result;
}

async function sendRecord(
  ctx: WorkerCtx,
  id: string,
  record: ScheduleRecord,
): Promise<{ ok: boolean; error?: string }> {
  const key = recordKey(id);
  try {
    const fresh = (await readRecord(ctx.kv, id)) ?? record;
    if (fresh.state === "on_hold" && record.state !== "scheduled") {
      return { ok: false, error: "on_hold" };
    }
    const access = await ctx.gmail.refresh(fresh.refreshToken);
    const response = await ctx.gmail.sendDraft(access, fresh.draftId);
    if (response.ok) {
      await ctx.kv.delete(key);
      return { ok: true };
    }
    const transient = response.status === 429 || response.status === 503;
    if (!transient && response.status >= 400 && response.status < 500) {
      await markFailed(ctx, id, fresh, `gmail_${response.status}`, response.status);
      return { ok: false, error: `gmail_${response.status}` };
    }
    await bumpAttempts(ctx, id, fresh, `gmail_${response.status}`, response.status);
    return { ok: false, error: `gmail_${response.status}` };
  } catch {
    await bumpAttempts(ctx, id, record, "send_failed");
    return { ok: false, error: "send_failed" };
  }
}

async function bumpAttempts(
  ctx: WorkerCtx,
  id: string,
  record: ScheduleRecord,
  reason: string,
  status?: number,
): Promise<void> {
  const attempts = (record.attempts ?? 0) + 1;
  if (attempts >= MAX_ATTEMPTS) {
    await markFailed(ctx, id, { ...record, attempts }, reason, status);
    return;
  }
  await writeRecord(ctx.kv, id, { ...record, attempts });
}

/**
 * A scheduled send that will never happen must not vanish silently: keep the
 * record in a failed state the app can surface, and mail the sender. The
 * Gmail draft is left where it is, so the mail itself is recoverable.
 */
async function markFailed(
  ctx: WorkerCtx,
  id: string,
  record: ScheduleRecord,
  reason: string,
  status?: number,
): Promise<void> {
  const failed: ScheduleRecord = {
    ...record,
    state: "failed",
    failure: { reason, at: ctx.now(), ...(status ? { status } : {}) },
  };
  await writeRecord(ctx.kv, id, failed);
  await notifyFailure(ctx, failed, reason).catch(() => undefined);
}

async function notifyFailure(ctx: WorkerCtx, record: ScheduleRecord, reason: string): Promise<void> {
  const to = record.ownerEmail ?? record.senderEmail;
  if (!to) return;
  const access = await ctx.gmail.refresh(record.refreshToken);
  await ctx.gmail.notify(
    access,
    to,
    "Scheduled email did not send",
    `A scheduled email in z8l could not be sent (${reason}). ` +
      "It was not delivered. The draft is still in Gmail Drafts, and the failed schedule is kept in z8l so you can retry or cancel it.",
  );
}

export function plainTextsFromGmailThread(thread: unknown): ThreadMessage[] {
  if (!thread || typeof thread !== "object") return [];
  const messages = (thread as { messages?: unknown }).messages;
  if (!Array.isArray(messages)) return [];
  const out: ThreadMessage[] = [];
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    const payload = (message as { payload?: unknown }).payload;
    if (!payload || typeof payload !== "object") continue;
    const headers = (payload as { headers?: { name?: string; value?: string }[] }).headers ?? [];
    const from = headers.find((header) => header.name?.toLowerCase() === "from")?.value ?? "";
    const text = findPlain(payload);
    if (from || text) out.push({ from, text });
  }
  return out;
}

function findPlain(part: unknown): string {
  if (!part || typeof part !== "object") return "";
  const node = part as { mimeType?: string; body?: { data?: string }; parts?: unknown[] };
  if (node.mimeType === "text/plain" && node.body?.data) return decodeBase64Url(node.body.data);
  if (Array.isArray(node.parts)) {
    for (const child of node.parts) {
      const text = findPlain(child);
      if (text) return text;
    }
  }
  if (node.body?.data && (!node.mimeType || node.mimeType.startsWith("text/"))) {
    return decodeBase64Url(node.body.data);
  }
  return "";
}

function decodeBase64Url(data: string): string {
  try {
    return new TextDecoder().decode(base64UrlToBytes(data));
  } catch {
    return "";
  }
}

export function storedRecordHasContent(record: ScheduleRecord): boolean {
  const blob = JSON.stringify(record);
  return /"body"|"html"|"subject"|"attachments"/.test(blob);
}
