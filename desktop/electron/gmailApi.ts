import {
  backoffDelayMs,
  gmailCallLabel,
  gmailUnits,
  GMAIL_MINUTE_UNITS,
  GmailLimiter,
  isIdempotentGmailRequest,
  isQuotaFailure,
  isTransientStatus,
  MAX_ATTEMPTS,
  Priority,
  retryAfterFromMessage,
  shouldRetry,
  type PriorityValue,
} from "./gmailQuota.js";
import { accountUnreadThreads } from "./unreadAccount.js";
import { fetchTextWithTimeout, gmailTimeoutMs, type FetchedText } from "./fetchTimeout.js";
import type { GmailLabel, GmailLabelColor, GmailLabelListVisibility, GmailMessageListVisibility } from "./types.js";

/** A Gmail settings filter. Criteria and action stay open so we can tell ours from the user's. */
export type GmailSettingsFilter = {
  id?: string;
  criteria?: Record<string, unknown>;
  action?: Record<string, unknown>;
};

export type GmailFilterRule = {
  criteria: Record<string, unknown>;
  action: Record<string, unknown>;
};

export type GmailForwardingAddress = {
  forwardingEmail?: string;
  verificationStatus?: string;
};

export type SendAsIdentity = {
  email: string;
  name: string;
  isDefault: boolean;
  isPrimary: boolean;
};

export type VacationSettings = {
  enableAutoReply: boolean;
  responseSubject: string;
  responseBodyPlainText: string;
  restrictToContacts: boolean;
  restrictToDomain: boolean;
  /** Epoch ms as a string, per Gmail's API. */
  startTime?: string;
  endTime?: string;
};

const QUOTA_REASONS = new Set([
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "quotaExceeded",
  // The daily cap. Missing it here read as an auth/permission failure: no
  // backoff, and every poll hammered Gmail for the rest of the day.
  "dailyLimitExceeded",
]);
const QUOTA_MESSAGE = /quota exceeded|units per minute|rate.?limit|daily limit exceeded/i;

/** One limiter per Google user, shared by every client instance and every access token. */
const limiters = new Map<string, GmailLimiter>();

export function limiterFor(userKey: string): GmailLimiter {
  let limiter = limiters.get(userKey);
  if (!limiter) {
    limiter = new GmailLimiter();
    limiters.set(userKey, limiter);
  }
  return limiter;
}

/** Tests swap in a limiter with a fake clock. */
export function registerLimiter(userKey: string, limiter: GmailLimiter): void {
  limiters.set(userKey, limiter);
}

export type GmailUsage = {
  percent: number;
  units: number;
  cap: number;
  pausedMs: number;
  jobs: { label: string; units: number; state: "wait" | "run" }[];
};

/** Last minute of Gmail units across every signed-in limiter, plus the calls in flight. */
export function gmailUsage(): GmailUsage {
  let units = 0;
  let pausedMs = 0;
  const jobs: GmailUsage["jobs"] = [];
  for (const limiter of limiters.values()) {
    const snap = limiter.activity();
    units += snap.units;
    pausedMs = Math.max(pausedMs, snap.pausedMs);
    jobs.push(...snap.jobs);
  }
  return {
    percent: Math.min(100, Math.round((units / GMAIL_MINUTE_UNITS) * 100)),
    units,
    cap: GMAIL_MINUTE_UNITS,
    pausedMs,
    jobs,
  };
}

export function isGmailQuotaStatus(
  status: number,
  parsed: { message: string; reason?: string },
): boolean {
  return isQuotaFailure(status, parsed);
}

export function shouldRetryGmailRequest(
  status: number,
  parsed: { message: string; reason?: string },
  attempt: number,
  retryAfterMs?: number,
  idempotent = true,
): boolean {
  return shouldRetry(status, parsed, attempt, retryAfterMs, idempotent);
}

export { isIdempotentGmailRequest };

export function gmailRetryBackoffMs(attempt: number, retryAfterMs?: number): number {
  return backoffDelayMs(attempt, retryAfterMs);
}

export class GmailAPIError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;
  readonly reason?: string;
  /**
   * A non-idempotent call (a send, a draft create) failed in a way that does
   * not prove Gmail rejected it — a 5xx or a dropped connection after the
   * request went out. It may have committed. Never auto-retry these, and
   * tell the user to check before resending by hand.
   */
  readonly ambiguous: boolean;

  constructor(
    status: number,
    message: string,
    extras: { retryAfterMs?: number; reason?: string; ambiguous?: boolean } = {},
  ) {
    super(status ? `Gmail API error (${status}): ${message}` : message);
    this.name = "GmailAPIError";
    this.status = status;
    this.retryAfterMs = extras.retryAfterMs;
    this.reason = extras.reason;
    this.ambiguous = extras.ambiguous === true;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isQuotaExceeded(): boolean {
    if (this.status === 429) return true;
    if (this.status !== 403) return false;
    if (this.reason && QUOTA_REASONS.has(this.reason)) return true;
    return QUOTA_MESSAGE.test(this.message);
  }
}

export function isGmailQuotaError(error: unknown): error is GmailAPIError {
  return error instanceof GmailAPIError && error.isQuotaExceeded;
}

export function formatGmailQuotaWait(waitMs: number): string {
  const seconds = Math.max(1, Math.round(waitMs / 1000));
  if (seconds < 90) {
    return `Gmail’s rate limit is exhausted. Wait ${seconds} seconds, then click Resync.`;
  }
  const minutes = Math.max(1, Math.round(seconds / 60));
  return `Gmail’s rate limit is exhausted. Wait about ${minutes} minutes, then click Resync.`;
}

export function isGmailQuotaWaitMessage(message: string | null | undefined): boolean {
  return typeof message === "string" && /rate limit is exhausted/i.test(message);
}

/**
 * `metadata`: headers and snippet only (list sync). `files`: metadata plus each part's name, type and
 * attachment id, never the bytes (attachment search, so files in older threads can be found). `full`: everything.
 */
export type GmailThreadDetail = "metadata" | "files" | "full";

export type GmailThreadPage = {
  ids: string[];
  nextPageToken?: string;
  /** Gmail's estimate for this query. Rough, and only meaningful on the first page. */
  resultSizeEstimate?: number;
};

export type GmailProfile = {
  emailAddress?: string;
  historyId?: string;
};

export type GmailHeader = { name: string; value: string };
export type GmailBody = { size?: number; data?: string; attachmentId?: string };
export type GmailPayload = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: GmailBody;
  parts?: GmailPayload[];
};

export type GmailMessage = {
  id: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailPayload;
};

export type GmailThread = {
  id: string;
  messages?: GmailMessage[];
};

export type GmailSentMessage = {
  id: string;
  threadId?: string;
  labelIds?: string[];
};

export type GmailDraft = {
  id: string;
  message?: GmailSentMessage;
};

type GmailHistoryMessageRef = {
  id?: string;
  threadId?: string;
  labelIds?: string[];
};

export type GmailHistoryRecord = {
  id?: string;
  messages?: GmailHistoryMessageRef[];
  messagesAdded?: { message?: GmailHistoryMessageRef }[];
  messagesDeleted?: { message?: GmailHistoryMessageRef }[];
  labelsAdded?: { message?: GmailHistoryMessageRef; labelIds?: string[] }[];
  labelsRemoved?: { message?: GmailHistoryMessageRef; labelIds?: string[] }[];
};

export function historyThreadIDs(record: GmailHistoryRecord): string[] {
  const ids: string[] = [];
  const take = (ref?: GmailHistoryMessageRef) => {
    if (ref?.threadId) ids.push(ref.threadId);
  };
  for (const message of record.messages ?? []) take(message);
  for (const wrapper of record.messagesAdded ?? []) take(wrapper.message);
  for (const wrapper of record.messagesDeleted ?? []) take(wrapper.message);
  for (const change of record.labelsAdded ?? []) take(change.message);
  for (const change of record.labelsRemoved ?? []) take(change.message);
  return ids;
}

/** Gmail rejects a batchModify with more ids than this. */
export const MAX_BATCH_MODIFY_IDS = 1000;

import { INVITE_HEADERS } from "./inviteDetect.js";

const UA = "z8l/0.1";

const BASE = "https://gmail.googleapis.com/gmail/v1/";

/** Every field list trims the response only. Quota units are charged per method, not per byte. */
const FIELDS = {
  profile: "emailAddress,historyId",
  draftPage: "drafts(id,message(id,threadId)),nextPageToken",
  threadMetadata: "id,messages(id,threadId,labelIds,snippet,internalDate,payload(mimeType,headers))",
  /** Four levels of parts covers mixed > alternative > related and a forwarded message. No body data. */
  threadFiles: "id,messages(id,threadId,labelIds,snippet,internalDate,payload(partId,mimeType,filename,headers,body(attachmentId,size),parts(partId,mimeType,filename,headers,body(attachmentId,size),parts(partId,mimeType,filename,headers,body(attachmentId,size),parts(partId,mimeType,filename,headers,body(attachmentId,size),parts(partId,mimeType,filename,headers,body(attachmentId,size)))))))",
  /** One message with its part tree and inline part data (the .ics). Six levels of parts. */
  messageParts:
    "id,threadId,labelIds,snippet,internalDate,payload(partId,mimeType,filename,headers,body(attachmentId,size,data),parts(partId,mimeType,filename,body(attachmentId,size,data),parts(partId,mimeType,filename,body(attachmentId,size,data),parts(partId,mimeType,filename,body(attachmentId,size,data),parts(partId,mimeType,filename,body(attachmentId,size,data),parts(partId,mimeType,filename,body(attachmentId,size,data)))))))",
  history:
    "history(id,messages(id,threadId),messagesAdded(message(id,threadId,labelIds)),messagesDeleted(message(id,threadId)),labelsAdded(message(id,threadId),labelIds),labelsRemoved(message(id,threadId),labelIds)),nextPageToken,historyId",
} as const;

const METADATA_HEADERS = [
  "From",
  "To",
  "Cc",
  "Bcc",
  "Reply-To",
  "List-Id",
  "Delivered-To",
  "Subject",
  "Date",
  "Message-ID",
  "References",
  "In-Reply-To",
  "List-Unsubscribe",
  "List-Unsubscribe-Post",
  // Free calendar-invite signals (inviteDetect.ts): a single-part invite or Outlook's Content-Class.
  ...INVITE_HEADERS,
];

export class GmailHistoryTooLargeError extends Error {
  constructor() {
    super("Gmail history is too large to replay");
    this.name = "GmailHistoryTooLargeError";
  }
}

/**
 * True when Gmail rejected a page token as stale/invalid (400). The message
 * arrives in several shapes — "Invalid page token", "pageToken is invalid",
 * "Invalid value for page_token" — and matching only /page\s*token/ missed
 * the underscore/camel forms, leaving search/Space walks replaying a dead
 * token forever.
 */
export function isStalePageTokenError(error: unknown): boolean {
  if (!(error instanceof GmailAPIError) || error.status !== 400) return false;
  return /page[_ ]?token|invalid[^.]*\btoken\b|\btoken\b[^.]*invalid/i.test(error.message);
}

/** Largest Gmail history id among the candidates (numeric, never regresses). */
export function maxHistoryId(...ids: readonly (string | undefined)[]): string | undefined {
  let best: string | undefined;
  let bestValue = -1n;
  for (const id of ids) {
    if (!id || !/^\d+$/.test(id)) continue;
    const value = BigInt(id);
    if (value > bestValue) {
      bestValue = value;
      best = id;
    }
  }
  return best;
}

/** A 200 whose body is not the shape the endpoint promises. Never a valid empty result. */
export function malformedGmailResponse(path: string, detail: string): GmailAPIError {
  return new GmailAPIError(0, `Gmail returned a malformed response for ${path}: ${detail}`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type GmailClientOptions = {
  /** Which Google user's quota this client spends. Defaults to the one signed-in account. */
  userKey?: string;
  limiter?: GmailLimiter;
  /** `Priority.send` > `Priority.interactive` > `Priority.background`. */
  priority?: PriorityValue;
  /** Joins a queued limiter job so a click can promote a background hydrate. */
  quotaKey?: string;
  /** Live priority; a join/promote updates this before `limiter.run` reads it. */
  priorityRef?: { current: PriorityValue };
  fetchImpl?: typeof fetch;
  random?: () => number;
};

/** One row of `drafts.list`: the draft ID and the message it currently holds. */
export type GmailDraftRef = { id: string; messageId?: string; threadId?: string };

export type GmailDraftPage = { drafts: GmailDraftRef[]; nextPageToken?: string };

export type GmailWatchResponse = { historyId?: string; expiration?: string };

type RequestSpec = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  query?: URLSearchParams;
  body?: unknown;
  /** Quota units this call costs. */
  cost: number;
};


/** Gmail only accepts this predefined palette for label colors (users.labels Color). */
export const GMAIL_ALLOWED_LABEL_COLORS: ReadonlySet<string> = new Set(
  ("#000000 #434343 #666666 #999999 #cccccc #efefef #f3f3f3 #ffffff #fb4c2f #ffad47 #fad165 " +
    "#16a766 #43d692 #4a86e8 #a479e2 #f691b3 #f6c5be #ffe6c7 #fef1d1 #b9e4d0 #c6f3de #c9daf8 " +
    "#e4d7f5 #fcdee8 #efa093 #ffd6a2 #fce8b3 #89d3b2 #a0eac9 #a4c2f4 #d0bcf1 #fbc8d9 #e66550 " +
    "#ffbc6b #fcda83 #44b984 #68dfa9 #6d9eeb #b694e8 #f7a7c0 #cc3a21 #eaa041 #f2c960 #149e60 " +
    "#3dc789 #3c78d8 #8e63ce #e07798 #ac2b16 #cf8933 #d5ae49 #0b804b #2a9c68 #285bac #653e9b " +
    "#b65775 #822111 #a46a21 #aa8831 #076239 #1a764d #1c4587 #41236d #83334c #464646 #e7e7e7 " +
    "#0d3472 #b6cff5 #0d3b44 #98d7e4 #3d188e #e3d7ff #711a36 #fbd3e0 #8a1c0a #f2b2a8 #7a2e0b " +
    "#ffc8af #7a4706 #ffdeb5 #594c05 #fbe983 #684e07 #fdedc1 #0b4f30 #b3efd3 #04502e #a2dcc1 " +
    "#c2c2c2 #4986e7 #2da2bb #b99aff #994a64 #f691b2 #ff7537 #ffad46 #662e37 #ebdbde #cca6ac " +
    "#094228 #42d692 #16a765 #757575 #1e53b8 #007286 #7858c3 #c2185b #d93025 #54240e #633e04 " +
    "#521d28 #202124 #083018").split(" "),
);

/** Colors z8l shipped that Gmail never accepted, mapped to the nearest allowed value. */
const LABEL_COLOR_ALIASES: Record<string, string> = { "#149e5e": "#149e60" };

export function normalizeGmailColorValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const lower = value.trim().toLowerCase();
  const mapped = LABEL_COLOR_ALIASES[lower] ?? lower;
  return GMAIL_ALLOWED_LABEL_COLORS.has(mapped) ? mapped : null;
}

/**
 * A color Gmail will accept, or null. Invalid stored colors (an old palette
 * typo, a hand-edited cache) must never fail a create/rename — they are
 * dropped or mapped, not sent.
 */
export function normalizeGmailLabelColor(color: unknown): GmailLabelColor | null {
  if (!color || typeof color !== "object") return null;
  const pair = color as { backgroundColor?: unknown; textColor?: unknown };
  const backgroundColor = normalizeGmailColorValue(pair.backgroundColor);
  if (!backgroundColor) return null;
  const textColor = normalizeGmailColorValue(pair.textColor) ?? "#ffffff";
  return { backgroundColor, textColor };
}

const RESERVED_LABEL_NAMES = new Set([
  "inbox", "sent", "sent mail", "draft", "drafts", "spam", "trash", "unread", "starred",
  "important", "chat", "chats", "all mail", "scheduled", "snoozed", "muted",
]);

/**
 * Normalize a user label name: trim each "/" segment, reject empty segments
 * and names Gmail reserves for system labels, with a friendly message.
 * Display case of surviving segments is preserved.
 */
export function normalizeLabelName(name: unknown): string {
  const raw = typeof name === "string" ? name : "";
  const segments = raw.split("/").map((segment) => segment.trim());
  if (segments.length === 0 || segments.every((segment) => !segment)) {
    throw new GmailAPIError(0, "Enter a label name.");
  }
  if (segments.some((segment) => !segment)) {
    throw new GmailAPIError(0, "Label names can't have an empty part — check for a leading, trailing, or double “/”.");
  }
  if (segments.some((segment) => /[\u0000-\u001f\u007f]/.test(segment))) {
    throw new GmailAPIError(0, "Label names can't contain control characters.");
  }
  const first = segments[0]!.toLowerCase();
  if (first === "[gmail]" || first === "[imap]" || first.startsWith("[gmail]") || first.startsWith("[imap]")) {
    throw new GmailAPIError(0, "That name is reserved by Gmail. Pick a different label name.");
  }
  if (segments.length === 1 && RESERVED_LABEL_NAMES.has(first)) {
    throw new GmailAPIError(0, `“${segments[0]}” is reserved by Gmail. Pick a different label name.`);
  }
  return segments.join("/");
}

/** Non-throwing twin for renderer-side validation messages. */
export function labelNameProblem(name: unknown): string | null {
  try {
    normalizeLabelName(name);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Enter a label name.";
  }
}

type GmailLabelWire = {
  id?: string;
  name?: string;
  type?: string;
  color?: { textColor?: string; backgroundColor?: string } | null;
  labelListVisibility?: string;
  messageListVisibility?: string;
};

export function gmailLabelFromWire(label: GmailLabelWire): GmailLabel | null {
  if (!label.id || !label.name) return null;
  const background = label.color?.backgroundColor;
  const labelListVisibility: GmailLabelListVisibility | undefined =
    label.labelListVisibility === "labelHide" ||
    label.labelListVisibility === "labelShowIfUnread" ||
    label.labelListVisibility === "labelShow"
      ? label.labelListVisibility
      : undefined;
  const messageListVisibility: GmailMessageListVisibility | undefined =
    label.messageListVisibility === "hide" || label.messageListVisibility === "show"
      ? label.messageListVisibility
      : undefined;
  return {
    id: label.id,
    name: label.name,
    type: label.type ?? "user",
    // Keep Gmail's own color for display even if it is outside the write
    // palette (Gmail adds values over time); writes normalize separately.
    color: background
      ? { backgroundColor: background, textColor: label.color?.textColor ?? "#ffffff" }
      : undefined,
    ...(labelListVisibility ? { labelListVisibility } : {}),
    ...(messageListVisibility ? { messageListVisibility } : {}),
  };
}

/**
 * Validate a labels.list body. A malformed/empty list (no array, no system
 * labels) is a broken response, never proof the user deleted every label —
 * applying it would wipe the catalog, counts, and thread label ids.
 */
export function parseGmailLabelsList(page: unknown): GmailLabel[] {
  const labels = (page as { labels?: unknown } | null)?.labels;
  if (!Array.isArray(labels) || labels.length === 0) {
    throw malformedGmailResponse("users/me/labels", "labels list is missing or empty");
  }
  const hasSystem = labels.some((label) => {
    const row = label as GmailLabelWire;
    return row?.type === "system" || row?.id === "INBOX";
  });
  if (!hasSystem) {
    throw malformedGmailResponse("users/me/labels", "labels list has no system labels");
  }
  return labels
    .flatMap((label) => {
      const parsed = gmailLabelFromWire(label as GmailLabelWire);
      return parsed && parsed.type === "user" ? [parsed] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

function assertUserLabelID(id: string): string {
  const safe = typeof id === "string" ? id.trim() : "";
  if (!/^Label_[A-Za-z0-9_-]{1,80}$/.test(safe)) {
    throw new GmailAPIError(0, "Invalid label id");
  }
  return safe;
}

export class GmailAPIClient {
  private readonly limiter: GmailLimiter;
  private readonly priority: PriorityValue;
  private readonly quotaKey?: string;
  private readonly priorityRef?: { current: PriorityValue };
  private readonly fetchImpl: typeof fetch;
  private readonly random: () => number;

  constructor(
    private accessToken: string,
    options: GmailClientOptions = {},
  ) {
    this.limiter = options.limiter ?? limiterFor(options.userKey ?? "me");
    this.priority = options.priority ?? Priority.background;
    this.quotaKey = options.quotaKey;
    this.priorityRef = options.priorityRef;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.random = options.random ?? Math.random;
  }

  profile(): Promise<GmailProfile> {
    return this.get("users/me/profile", fields(FIELDS.profile), gmailUnits("getProfile"), (value) =>
      value.emailAddress || value.historyId ? null : "profile has neither emailAddress nor historyId",
    );
  }

  /**
   * Messages matching `q` / `labelIds`, collapsed to thread ids in Gmail's order.
   * Message search is what the API actually indexes. `threads.list` misses
   * mail the website still shows, so every list path goes through here.
   *
   * `maxResults` is messages per request (5 quota units, flat). Collapsing
   * can leave fewer threads than that, so a caller that wants a thread
   * target passes `minThreads`: extra pages are walked (bounded) until the
   * target is met or Gmail runs out. Ids are never truncated to the target —
   * the returned token sits after the last message consumed, and dropping
   * ids between the target and that token would skip mail. Without
   * `minThreads` this is exactly one request, as before.
   */
  async messageThreadPage(args: {
    query?: string;
    labelIds?: string[];
    maxResults?: number;
    pageToken?: string;
    includeSpamTrash?: boolean;
    /** Keep paging until at least this many distinct threads are collected. */
    minThreads?: number;
  }): Promise<GmailThreadPage> {
    const query = args.query?.trim();
    const labelIds = args.labelIds ?? [];
    // An explicit SPAM/TRASH label is a request for that mail; without the
    // flag Gmail omits it from messages.list results.
    const includeSpamTrash =
      args.includeSpamTrash ?? (queryNeedsSpamTrash(query) || labelIds.some((label) => label === "SPAM" || label === "TRASH"));
    const target = Math.max(0, Math.floor(args.minThreads ?? 0));
    const ids: string[] = [];
    const seen = new Set<string>();
    let pageToken = args.pageToken;
    let nextPageToken: string | undefined;
    let resultSizeEstimate: number | undefined;
    // One request normally; the fill walk is capped so a single chatty
    // thread cannot turn one list page into an unbounded scan. The caller
    // resumes from the returned token either way.
    const maxPages = target > 0 ? 4 : 1;
    for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
      const deficit = target - ids.length;
      const wanted =
        pageIndex === 0
          ? (args.maxResults ?? 30)
          : Math.min(100, Math.max(5, Math.ceil(deficit * 1.5)));
      const items = new URLSearchParams();
      items.set("maxResults", String(Math.min(100, Math.max(1, wanted))));
      if (query) items.set("q", query);
      for (const label of labelIds) items.append("labelIds", label);
      if (pageToken) items.set("pageToken", pageToken);
      if (includeSpamTrash) items.set("includeSpamTrash", "true");
      items.set("fields", "messages(id,threadId),nextPageToken,resultSizeEstimate");
      const page = await this.get<{ messages?: { id: string; threadId?: string }[]; nextPageToken?: string; resultSizeEstimate?: number }>(
        "users/me/messages",
        items,
        gmailUnits("messages.list"),
        (value) => (value.messages === undefined || Array.isArray(value.messages) ? null : "messages is not a list"),
      );
      if (pageIndex === 0 && typeof page.resultSizeEstimate === "number" && page.resultSizeEstimate > 0) {
        resultSizeEstimate = page.resultSizeEstimate;
      }
      for (const message of page.messages ?? []) {
        const threadID = message.threadId || message.id;
        if (!threadID || seen.has(threadID)) continue;
        seen.add(threadID);
        ids.push(threadID);
      }
      nextPageToken = page.nextPageToken;
      if (ids.length >= target || !nextPageToken || nextPageToken === pageToken) break;
      pageToken = nextPageToken;
    }
    return { ids, nextPageToken, resultSizeEstimate };
  }

  /**
   * Every message id that matches `query`, plus the thread ids.
   * Mark all as read uses this so a message that never reached the cache still loses UNREAD.
   */
  async listMatchingMessages(query: string, cap = 2000): Promise<{ messageIDs: string[]; threadIDs: string[] }> {
    const messageIDs: string[] = [];
    const threadIDs: string[] = [];
    const seenMessages = new Set<string>();
    const seenThreads = new Set<string>();
    let pageToken: string | undefined;
    const limit = Math.min(5000, Math.max(1, cap));
    for (let page = 0; page < 40 && messageIDs.length < limit; page += 1) {
      const items = new URLSearchParams();
      items.set("maxResults", String(Math.min(100, limit - messageIDs.length)));
      items.set("q", query);
      if (pageToken) items.set("pageToken", pageToken);
      // Without this, `in:spam` / `in:trash` sweeps (mark-all-read, filter
      // apply/count) match nothing: Gmail omits spam/trash unless asked.
      if (queryNeedsSpamTrash(query)) items.set("includeSpamTrash", "true");
      items.set("fields", "messages(id,threadId),nextPageToken");
      const body = await this.get<{ messages?: { id: string; threadId?: string }[]; nextPageToken?: string }>(
        "users/me/messages",
        items,
        gmailUnits("messages.list"),
        (value) => (value.messages === undefined || Array.isArray(value.messages) ? null : "messages is not a list"),
      );
      for (const message of body.messages ?? []) {
        if (message.id && !seenMessages.has(message.id)) {
          seenMessages.add(message.id);
          messageIDs.push(message.id);
        }
        const threadID = message.threadId || message.id;
        if (threadID && !seenThreads.has(threadID)) {
          seenThreads.add(threadID);
          threadIDs.push(threadID);
        }
      }
      pageToken = body.nextPageToken || undefined;
      if (!pageToken) break;
    }
    return { messageIDs, threadIDs };
  }

  thread(id: string, detail: GmailThreadDetail = "full"): Promise<GmailThread> {
    const items = new URLSearchParams();
    const path = `users/me/threads/${encodeURIComponent(id)}`;
    // An empty/glitchy 200 here used to count as success: the thread mapped
    // to nothing, was dropped, and the history cursor advanced past it.
    const validate = (value: GmailThread): string | null => {
      if (value.id !== id) return `thread id ${String(value.id)} does not match ${id}`;
      if (!Array.isArray(value.messages) || value.messages.length === 0) return "thread has no messages";
      if (value.messages.some((message) => !message?.id)) return "a message has no id";
      return null;
    };
    if (detail === "full") {
      items.set("format", "full");
      return this.get(path, items, gmailUnits("threads.get", "full"), validate);
    }
    if (detail === "files") {
      // format=metadata never returns parts, so this is format=full trimmed by the field mask to part names and ids.
      items.set("format", "full");
      items.set("fields", FIELDS.threadFiles);
      return this.get(path, items, gmailUnits("threads.get", "full"), validate);
    }
    items.set("format", "metadata");
    for (const header of METADATA_HEADERS) items.append("metadataHeaders", header);
    items.set("fields", FIELDS.threadMetadata);
    return this.get(path, items, gmailUnits("threads.get", "metadata"), validate);
  }

  /**
   * The RFC 5322 Message-ID of one message, for "copy message link" on a message whose headers were
   * never cached. 20 units (messages.get, metadata), one header, nothing else in the response.
   */
  async rfcMessageID(gmailMessageID: string): Promise<string | undefined> {
    const items = new URLSearchParams();
    items.set("format", "metadata");
    items.append("metadataHeaders", "Message-ID");
    items.set("fields", "id,payload/headers");
    const message = await this.get<{ payload?: { headers?: { name: string; value: string }[] } }>(
      `users/me/messages/${encodeURIComponent(gmailMessageID)}`,
      items,
      gmailUnits("messages.get", "metadata"),
    );
    const header = message.payload?.headers?.find((h) => h.name.toLowerCase() === "message-id");
    return header?.value;
  }

  /** From, Subject, snippet, and labels for a banner. Metadata only, no body. */
  messageNotice(id: string): Promise<{
    id?: string;
    threadId?: string;
    labelIds?: string[];
    snippet?: string;
    payload?: { headers?: GmailHeader[] };
  }> {
    const items = new URLSearchParams();
    items.set("format", "metadata");
    items.append("metadataHeaders", "From");
    items.append("metadataHeaders", "Subject");
    items.set("fields", "id,threadId,labelIds,snippet,payload/headers");
    return this.get(
      `users/me/messages/${encodeURIComponent(id)}`,
      items,
      gmailUnits("messages.get", "metadata"),
    );
  }

  /**
   * One message with its part tree and the inline part bodies, for reading a calendar invite.
   * messages.get format=full: 60 units, whatever the field mask trims.
   */
  messageParts(gmailMessageID: string): Promise<GmailMessage> {
    const items = new URLSearchParams();
    items.set("format", "full");
    items.set("fields", FIELDS.messageParts);
    return this.get(`users/me/messages/${encodeURIComponent(gmailMessageID)}`, items, gmailUnits("messages.get", "full"), (value) =>
      value.id ? null : "message has no id",
    );
  }

  /**
   * Message ids (not threads) matching `q`, one page. The invite sweep uses it with
   * `filename:ics OR filename:vcs`. messages.list: 5 units per page of up to 100.
   */
  async messageIdPage(args: { query: string; maxResults?: number; pageToken?: string }): Promise<{ messages: { id: string; threadId: string }[]; nextPageToken?: string }> {
    const items = new URLSearchParams();
    items.set("maxResults", String(Math.min(100, Math.max(1, args.maxResults ?? 100))));
    items.set("q", args.query);
    if (args.pageToken) items.set("pageToken", args.pageToken);
    if (queryNeedsSpamTrash(args.query)) items.set("includeSpamTrash", "true");
    items.set("fields", "messages(id,threadId),nextPageToken");
    const page = await this.get<{ messages?: { id: string; threadId?: string }[]; nextPageToken?: string }>(
      "users/me/messages",
      items,
      gmailUnits("messages.list"),
    );
    return {
      messages: (page.messages ?? []).filter((m) => m.id).map((m) => ({ id: m.id, threadId: m.threadId || m.id })),
      nextPageToken: page.nextPageToken,
    };
  }

  async threadIfExists(id: string, detail: GmailThreadDetail = "full"): Promise<GmailThread | null> {
    try {
      return await this.thread(id, detail);
    } catch (error) {
      if (error instanceof GmailAPIError && error.isNotFound) return null;
      throw error;
    }
  }

  /**
   * Changes since `startHistoryId`. `maxPages` bounds how much history one call will replay;
   * past it we throw `GmailHistoryTooLargeError` and the caller does a bounded full resync.
   */
  async history(
    startHistoryId: string,
    options: { maxPages?: number } = {},
  ): Promise<{ records: GmailHistoryRecord[]; historyId: string }> {
    const maxPages = options.maxPages ?? 8;
    const records: GmailHistoryRecord[] = [];
    let pageToken: string | undefined;
    let latest = startHistoryId;
    let pages = 0;
    while (true) {
      const items = new URLSearchParams();
      items.set("startHistoryId", startHistoryId);
      items.set("maxResults", "500");
      for (const type of ["messageAdded", "messageDeleted", "labelAdded", "labelRemoved"]) {
        items.append("historyTypes", type);
      }
      if (pageToken) items.set("pageToken", pageToken);
      items.set("fields", FIELDS.history);
      const page = await this.get<{
        history?: GmailHistoryRecord[];
        nextPageToken?: string;
        historyId?: string;
      }>("users/me/history", items, gmailUnits("history.list"), (value) => {
        if (!value.historyId) return "history response has no historyId";
        if (value.history !== undefined && !Array.isArray(value.history)) return "history is not a list";
        return null;
      });
      pages += 1;
      records.push(...(page.history ?? []));
      // Cursor is the max id seen — start, every page's historyId, and every
      // record id — never the last page's alone, which can regress or sit
      // behind records already replayed.
      latest =
        maxHistoryId(latest, page.historyId, ...(page.history ?? []).map((record) => record.id)) ?? latest;
      pageToken = page.nextPageToken;
      if (!pageToken) break;
      if (pages >= maxPages) throw new GmailHistoryTooLargeError();
    }
    return { records, historyId: latest };
  }

  /** `users.watch`. Gmail pushes to `topicName` until the watch expires (7 days). */
  watch(topicName: string): Promise<GmailWatchResponse> {
    return this.post<GmailWatchResponse>("users/me/watch", { topicName }, gmailUnits("watch"));
  }

  async stopWatch(): Promise<void> {
    await this.post("users/me/stop", {}, gmailUnits("stop"));
  }

  async modifyThread(id: string, addLabelIds: string[] = [], removeLabelIds: string[] = []): Promise<void> {
    await this.post(
      `users/me/threads/${encodeURIComponent(id)}/modify`,
      {
        addLabelIds: addLabelIds.length ? addLabelIds : undefined,
        removeLabelIds: removeLabelIds.length ? removeLabelIds : undefined,
      },
      gmailUnits("threads.modify"),
    );
  }

  /**
   * `users.messages.batchModify`: the same label change on up to 1,000 messages for a flat 50 units,
   * where threads.modify costs 10 per thread. Takes message ids, not thread ids.
   */
  async batchModifyMessages(ids: string[], addLabelIds: string[] = [], removeLabelIds: string[] = []): Promise<void> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    if (unique.length > MAX_BATCH_MODIFY_IDS) {
      throw new Error(`batchModify takes at most ${MAX_BATCH_MODIFY_IDS} message ids`);
    }
    await this.post(
      "users/me/messages/batchModify",
      {
        ids: unique,
        addLabelIds: addLabelIds.length ? addLabelIds : undefined,
        removeLabelIds: removeLabelIds.length ? removeLabelIds : undefined,
      },
      gmailUnits("messages.batchModify"),
    );
  }

  async trashThread(id: string): Promise<void> {
    await this.post(`users/me/threads/${encodeURIComponent(id)}/trash`, {}, gmailUnits("threads.trash"));
  }

  async untrashThread(id: string): Promise<void> {
    await this.post(`users/me/threads/${encodeURIComponent(id)}/untrash`, {}, gmailUnits("threads.untrash"));
  }

  attachment(messageId: string, attachmentId: string): Promise<{ size?: number; data?: string }> {
    return this.get(
      `users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
      undefined,
      gmailUnits("messages.attachments.get"),
    );
  }

  /** Send-as identities with display names, for the composer From picker. */
  async listSendAsDetails(): Promise<SendAsIdentity[]> {
    const page = await this.get<{
      sendAs?: {
        sendAsEmail?: string;
        displayName?: string;
        isDefault?: boolean;
        isPrimary?: boolean;
        verificationStatus?: string;
      }[];
    }>("users/me/settings/sendAs", undefined, gmailUnits("settings.sendAs.list"));
    const seen = new Set<string>();
    const out: SendAsIdentity[] = [];
    for (const entry of page.sendAs ?? []) {
      const email = entry.sendAsEmail?.trim().toLowerCase() ?? "";
      if (!email.includes("@") || seen.has(email)) continue;
      if (entry.verificationStatus && entry.verificationStatus !== "accepted") continue;
      seen.add(email);
      out.push({
        email,
        name: entry.displayName?.trim() ?? "",
        isDefault: Boolean(entry.isDefault),
        isPrimary: Boolean(entry.isPrimary),
      });
    }
    return out.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.email.localeCompare(b.email));
  }

  /** The user's send-as addresses (aliases), lowercase. Needs only the gmail.modify scope sign-in already asks for. */
  async listSendAs(): Promise<string[]> {
    const page = await this.get<{ sendAs?: { sendAsEmail?: string }[] }>(
      "users/me/settings/sendAs",
      undefined,
      gmailUnits("settings.sendAs.list"),
    );
    const emails = (page.sendAs ?? [])
      .map((entry) => entry.sendAsEmail?.trim().toLowerCase() ?? "")
      .filter((email) => email.includes("@"));
    return [...new Set(emails)].sort();
  }

  /** Thread totals for one label. `labels.get` is 1 quota unit. A missing label is null. */
  async labelCounts(id: string): Promise<{ threadsUnread: number; threadsTotal: number; messagesUnread: number }> {
    const safe = id.trim();
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(safe)) {
      throw new GmailAPIError(0, "Invalid label id");
    }
    const label = await this.get<{ threadsUnread?: number; threadsTotal?: number; messagesUnread?: number }>(
      `users/me/labels/${encodeURIComponent(safe)}`,
      fields("threadsUnread,threadsTotal,messagesUnread"),
      gmailUnits("labels.get"),
      (value) =>
        [value.threadsUnread, value.threadsTotal, value.messagesUnread].some(
          (count) => typeof count === "number",
        )
          ? null
          : "label counts are missing",
    );
    return {
      threadsUnread: nonNegativeInt(label.threadsUnread),
      threadsTotal: nonNegativeInt(label.threadsTotal),
      messagesUnread: nonNegativeInt(label.messagesUnread),
    };
  }

  /**
   * Thread counts for many labels. One missing label is skipped. Any other failure
   * rejects the whole call so the caller can keep the counts it already has.
   */
  async labelThreadCounts(ids: string[]): Promise<Record<string, { threadsUnread: number; threadsTotal: number }>> {
    const unique = [...new Set(ids.map((id) => id.trim()).filter((id) => /^[A-Za-z0-9_-]{1,80}$/.test(id)))];
    const rows = await Promise.all(
      unique.map(async (id) => {
        try {
          const label = await this.labelCounts(id);
          return [id, { threadsUnread: label.threadsUnread, threadsTotal: label.threadsTotal }] as const;
        } catch (error) {
          if (error instanceof GmailAPIError && error.isNotFound) return null;
          throw error;
        }
      }),
    );
    const counts: Record<string, { threadsUnread: number; threadsTotal: number }> = {};
    for (const row of rows) {
      if (row) counts[row[0]] = row[1];
    }
    return counts;
  }

  /**
   * Unread threads in the whole account, excluding spam and trash.
   * Matches the Unread list query `is:unread -in:spam -in:trash`.
   */
  async accountUnread(): Promise<number> {
    const [unread, spam, trash] = await Promise.all([
      this.labelCounts("UNREAD"),
      this.labelCounts("SPAM"),
      this.labelCounts("TRASH"),
    ]);
    return accountUnreadThreads({
      unread: unread.threadsUnread,
      spam: spam.threadsUnread,
      trash: trash.threadsUnread,
    });
  }

  /** Every filter on the account. Gmail returns the full list in one response. */
  async listFilters(): Promise<GmailSettingsFilter[]> {
    const items = new URLSearchParams();
    items.set("fields", "filter(id,criteria,action)");
    const body = await this.get<{ filter?: GmailSettingsFilter[] }>(
      "users/me/settings/filters",
      items,
      gmailUnits("settings.filters.list"),
    );
    return (body.filter ?? []).filter((filter) => Boolean(filter.id));
  }

  /** New mail matching `query` arrives without the unread label. Does not change mail already here. */
  createFilter(query: string): Promise<{ id?: string }> {
    return this.post(
      "users/me/settings/filters",
      { criteria: { query }, action: { removeLabelIds: ["UNREAD"] } },
      gmailUnits("settings.filters.create"),
    );
  }

  deleteFilter(id: string): Promise<void> {
    return this.del(`users/me/settings/filters/${encodeURIComponent(id)}`, gmailUnits("settings.filters.delete"));
  }

  /** General filter: criteria + action as Gmail's settings API takes them. */
  createFilterRule(rule: GmailFilterRule): Promise<{ id?: string }> {
    return this.post(
      "users/me/settings/filters",
      { criteria: rule.criteria, action: rule.action },
      gmailUnits("settings.filters.create"),
    );
  }

  /** Forwarding addresses on the account, including ones that are still pending. */
  async listForwardingAddresses(): Promise<GmailForwardingAddress[]> {
    const items = new URLSearchParams();
    items.set("fields", "forwardingAddresses(forwardingEmail,verificationStatus)");
    const body = await this.get<{ forwardingAddresses?: GmailForwardingAddress[] }>(
      "users/me/settings/forwardingAddresses",
      items,
      gmailUnits("settings.forwardingAddresses.list"),
    );
    return body.forwardingAddresses ?? [];
  }

  /**
   * True Block sender, the way Gmail web does it: a filter from that address
   * that skips the inbox and deletes. Existing mail is untouched.
   */
  blockSender(email: string): Promise<{ id?: string }> {
    const from = email.trim().toLowerCase();
    if (!from.includes("@")) throw new GmailAPIError(0, "Enter a sender email to block.");
    return this.createFilterRule({
      criteria: { from },
      action: { removeLabelIds: ["INBOX"], addLabelIds: ["TRASH"] },
    });
  }

  async getVacation(): Promise<VacationSettings> {
    const body = await this.get<VacationSettings>(
      "users/me/settings/vacation",
      undefined,
      gmailUnits("settings.getVacation"),
    );
    return {
      enableAutoReply: Boolean(body.enableAutoReply),
      responseSubject: body.responseSubject ?? "",
      responseBodyPlainText: body.responseBodyPlainText ?? "",
      restrictToContacts: Boolean(body.restrictToContacts),
      restrictToDomain: Boolean(body.restrictToDomain),
      startTime: body.startTime,
      endTime: body.endTime,
    };
  }

  async updateVacation(settings: VacationSettings): Promise<VacationSettings> {
    return this.put<VacationSettings>(
      "users/me/settings/vacation",
      settings,
      gmailUnits("settings.updateVacation"),
    );
  }

  /**
   * Delete one user label. Gmail removes it from every thread. A 404 means it is already gone.
   * System labels (INBOX, and the rest) are not accepted here.
   */
  /** Delete a thread forever (threads.delete). Irreversible in Gmail. */
  async deleteThread(id: string): Promise<void> {
    await this.del(`users/me/threads/${encodeURIComponent(id)}`, gmailUnits("threads.delete"));
  }

  /** Delete one message forever (messages.delete). Irreversible in Gmail. */
  async deleteMessage(id: string): Promise<void> {
    await this.del(`users/me/messages/${encodeURIComponent(id)}`, gmailUnits("messages.delete"));
  }

  /** Move one message to Trash (messages.trash). */
  async trashMessage(id: string): Promise<void> {
    await this.post(`users/me/messages/${encodeURIComponent(id)}/trash`, {}, gmailUnits("messages.trash"));
  }

  async deleteUserLabel(id: string): Promise<void> {
    const safe = assertUserLabelID(id);
    await this.del(`users/me/labels/${encodeURIComponent(safe)}`, gmailUnits("labels.delete"));
  }

  /**
   * Create a user label and show it in the label list.
   * Gmail returns the new id. A duplicate name comes back as 409 (sometimes 400).
   * An invalid stored color is dropped/mapped instead of failing the create.
   */
  async createUserLabel(
    name: string,
    color?: { backgroundColor: string; textColor: string } | null,
  ): Promise<GmailLabel> {
    const next = normalizeLabelName(name);
    const safeColor = normalizeGmailLabelColor(color);
    const body: {
      name: string;
      labelListVisibility: "labelShow";
      messageListVisibility: "show";
      color?: GmailLabelColor;
    } = {
      name: next,
      labelListVisibility: "labelShow",
      messageListVisibility: "show",
    };
    if (safeColor) body.color = safeColor;
    const created = await this.post<GmailLabelWire>("users/me/labels", body, gmailUnits("labels.create"));
    const parsed = gmailLabelFromWire(created);
    if (!parsed) throw new GmailAPIError(0, "Gmail did not return the new label.");
    return {
      ...parsed,
      color: parsed.color ?? safeColor ?? undefined,
      labelListVisibility: parsed.labelListVisibility ?? "labelShow",
      messageListVisibility: parsed.messageListVisibility ?? "show",
    };
  }

  /** Rename a user label. Other fields (color, visibility) stay as Gmail has them. */
  async updateUserLabel(id: string, name: string): Promise<GmailLabel | null> {
    const safe = assertUserLabelID(id);
    const next = normalizeLabelName(name);
    const updated = await this.patch<GmailLabelWire>(
      `users/me/labels/${encodeURIComponent(safe)}`,
      { name: next },
      gmailUnits("labels.update"),
    );
    return updated ? gmailLabelFromWire(updated) : null;
  }

  /** One user label as Gmail has it, or null when Gmail says it is gone (404). */
  async getUserLabel(id: string): Promise<GmailLabel | null> {
    const safe = assertUserLabelID(id);
    try {
      const label = await this.get<GmailLabelWire>(
        `users/me/labels/${encodeURIComponent(safe)}`,
        undefined,
        gmailUnits("labels.get"),
      );
      return gmailLabelFromWire(label);
    } catch (error) {
      if (error instanceof GmailAPIError && error.isNotFound) return null;
      throw error;
    }
  }

  /**
   * Set or clear a user label's color on Gmail and return the label Gmail
   * stored. Clearing PATCHes `color: null`; if Gmail keeps the old color in
   * its response (or rejects the null), fall back to a full PUT without a
   * color field, preserving name and visibility. If neither clears it, this
   * throws instead of pretending the clear synced.
   */
  async setUserLabelColor(id: string, color: GmailLabelColor | null): Promise<GmailLabel | null> {
    const safe = assertUserLabelID(id);
    const safeColor = color ? normalizeGmailLabelColor(color) : null;
    if (color && !safeColor) {
      throw new GmailAPIError(0, "That color isn't one Gmail allows for labels.");
    }
    if (safeColor) {
      const updated = await this.patch<GmailLabelWire>(
        `users/me/labels/${encodeURIComponent(safe)}`,
        { color: safeColor },
        gmailUnits("labels.update"),
      );
      const parsed = updated ? gmailLabelFromWire(updated) : null;
      return parsed ? { ...parsed, color: parsed.color ?? safeColor } : null;
    }
    let patched: GmailLabel | null = null;
    try {
      const updated = await this.patch<GmailLabelWire>(
        `users/me/labels/${encodeURIComponent(safe)}`,
        { color: null },
        gmailUnits("labels.update"),
      );
      patched = updated ? gmailLabelFromWire(updated) : null;
      if (patched && !patched.color) return patched;
      if (!patched) {
        // Empty response: verify with a read before claiming the clear worked.
        const readBack = await this.getUserLabel(safe);
        if (!readBack || !readBack.color) return readBack;
        patched = readBack;
      }
    } catch (error) {
      if (error instanceof GmailAPIError && error.isNotFound) throw error;
      if (!(error instanceof GmailAPIError) || error.status !== 400) throw error;
      // Gmail rejected color:null; try the full-replace PUT below.
    }
    const current = patched ?? (await this.getUserLabel(safe));
    if (!current) return null;
    if (!current.color) return current;
    const replaced = await this.put<GmailLabelWire>(
      `users/me/labels/${encodeURIComponent(safe)}`,
      {
        id: safe,
        name: current.name,
        labelListVisibility: current.labelListVisibility ?? "labelShow",
        messageListVisibility: current.messageListVisibility ?? "show",
      },
      gmailUnits("labels.update"),
    );
    const parsed = replaced ? gmailLabelFromWire(replaced) : null;
    if (parsed?.color) {
      throw new GmailAPIError(0, "Gmail wouldn't clear that label color.");
    }
    return parsed ?? { ...current, color: undefined };
  }

  async listUserLabels(): Promise<GmailLabel[]> {
    const page = await this.get<{ labels?: GmailLabelWire[] }>(
      "users/me/labels",
      undefined,
      gmailUnits("labels.list"),
    );
    return parseGmailLabelsList(page);
  }

  async sendMessage(rfc822: Buffer, threadId?: string): Promise<GmailSentMessage> {
    const body: { raw: string; threadId?: string } = { raw: encodeBase64Url(rfc822) };
    const id = threadId?.trim();
    if (id) body.threadId = id;
    const sent = await this.post<GmailSentMessage>("users/me/messages/send", body, gmailUnits("messages.send"));
    if (!sent?.id) {
      throw new GmailAPIError(0, "Gmail did not return the sent message. Check Sent before resending.", {
        ambiguous: true,
      });
    }
    return sent;
  }

  async createDraft(rfc822: Buffer, threadId?: string): Promise<GmailDraft> {
    const message: { raw: string; threadId?: string } = { raw: encodeBase64Url(rfc822) };
    const id = threadId?.trim();
    if (id) message.threadId = id;
    const draft = await this.post<GmailDraft>("users/me/drafts", { message }, gmailUnits("drafts.create"));
    if (!draft?.id) {
      throw new GmailAPIError(0, "Gmail did not return the new draft. Check Drafts before retrying.", {
        ambiguous: true,
      });
    }
    return draft;
  }

  updateDraft(draftId: string, rfc822: Buffer, threadId?: string): Promise<GmailDraft> {
    const message: { raw: string; threadId?: string } = { raw: encodeBase64Url(rfc822) };
    const thread = threadId?.trim();
    if (thread) message.threadId = thread;
    return this.put<GmailDraft>(
      `users/me/drafts/${encodeURIComponent(draftId)}`,
      { id: draftId, message },
      gmailUnits("drafts.update"),
    );
  }

  deleteDraft(draftId: string): Promise<void> {
    const id = draftId.trim();
    if (!id) return Promise.resolve();
    return this.del(`users/me/drafts/${encodeURIComponent(id)}`, gmailUnits("drafts.delete"));
  }

  /** `drafts.list`, one page of up to 500. Gmail drafts are deleted by draft ID, which sync does not store. */
  async listDrafts(pageToken?: string): Promise<GmailDraftPage> {
    const items = new URLSearchParams();
    items.set("maxResults", "500");
    if (pageToken) items.set("pageToken", pageToken);
    items.set("fields", FIELDS.draftPage);
    const page = await this.get<{
      drafts?: { id?: string; message?: { id?: string; threadId?: string } }[];
      nextPageToken?: string;
    }>("users/me/drafts", items, gmailUnits("drafts.list"));
    const drafts = (page.drafts ?? []).flatMap((draft) =>
      draft.id ? [{ id: draft.id, messageId: draft.message?.id, threadId: draft.message?.threadId }] : [],
    );
    return { drafts, nextPageToken: page.nextPageToken || undefined };
  }

  /**
   * Draft IDs for the given Gmail message IDs. Pages through `drafts.list` until every ID is found
   * or the list ends. Message IDs with no draft (already deleted elsewhere) are left out.
   */
  async draftIdsForMessages(messageIds: string[], maxPages = 20): Promise<Map<string, string>> {
    const wanted = new Set(messageIds.map((id) => id.trim()).filter(Boolean));
    const found = new Map<string, string>();
    if (wanted.size === 0) return found;
    let pageToken: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const result = await this.listDrafts(pageToken);
      for (const draft of result.drafts) {
        if (draft.messageId && wanted.has(draft.messageId)) found.set(draft.messageId, draft.id);
      }
      if (found.size === wanted.size) break;
      pageToken = result.nextPageToken;
      if (!pageToken) break;
    }
    return found;
  }

  async draftIdForMessage(messageId: string): Promise<string | null> {
    const found = await this.draftIdsForMessages([messageId]);
    return found.get(messageId.trim()) ?? null;
  }

  /**
   * GET with shape validation. A fields mask that matches nothing (an empty
   * Drafts, Trash, or Spam list) comes back as a 200 with no body — that is
   * an empty object, valid only where the caller's validator accepts it.
   * Endpoints that must return something (profile, a thread, history) pass a
   * validator: an empty/glitchy 200 is retried once, then thrown as malformed
   * instead of poisoning cursors or advancing past mail. Unparseable JSON
   * gets the same treatment instead of escaping the retry loop as a raw
   * SyntaxError.
   */
  private async get<T>(
    path: string,
    items: URLSearchParams | undefined,
    cost: number,
    validate?: (value: T) => string | null,
  ): Promise<T> {
    let lastMalformed: GmailAPIError | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const text = await this.execute({ method: "GET", path, query: items, cost });
      let value: unknown;
      if (!text.trim()) {
        value = {};
      } else {
        try {
          value = JSON.parse(text) as unknown;
        } catch {
          lastMalformed = malformedGmailResponse(path, "body is not JSON");
          continue;
        }
      }
      if (!isPlainObject(value)) {
        lastMalformed = malformedGmailResponse(path, "body is not an object");
        continue;
      }
      const problem = validate?.(value as T) ?? null;
      if (problem) {
        lastMalformed = malformedGmailResponse(path, problem);
        continue;
      }
      return value as T;
    }
    throw lastMalformed ?? malformedGmailResponse(path, "unreadable response");
  }

  private parseWriteResponse<T>(path: string, text: string): T {
    if (!text.trim()) return undefined as T;
    let value: unknown;
    try {
      value = JSON.parse(text) as unknown;
    } catch {
      throw malformedGmailResponse(path, "body is not JSON");
    }
    if (!isPlainObject(value)) throw malformedGmailResponse(path, "body is not an object");
    return value as T;
  }

  private async del(path: string, cost: number): Promise<void> {
    await this.execute({ method: "DELETE", path, cost });
  }

  private async patch<T = void>(path: string, body: unknown, cost: number): Promise<T> {
    const text = await this.execute({ method: "PATCH", path, body, cost });
    return this.parseWriteResponse<T>(path, text);
  }

  private async put<T = void>(path: string, body: unknown, cost: number): Promise<T> {
    const text = await this.execute({ method: "PUT", path, body, cost });
    return this.parseWriteResponse<T>(path, text);
  }

  private async post<T = void>(path: string, body: unknown, cost: number): Promise<T> {
    const text = await this.execute({ method: "POST", path, body, cost });
    return this.parseWriteResponse<T>(path, text);
  }

  /**
   * One Gmail call: wait for quota budget, send, and retry with exponential
   * backoff and jitter. Quota rejections retry for every method (Gmail turned
   * the call away before processing it). 5xx and network failures retry only
   * for idempotent calls — replaying a send Gmail may already have committed
   * delivers duplicates. Retries pay their units again, because Gmail counts
   * rejected requests too.
   */
  private async execute(spec: RequestSpec): Promise<string> {
    const url = new URL(BASE + spec.path);
    if (spec.query) url.search = spec.query.toString();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.accessToken}`,
      "User-Agent": UA,
    };
    let body: string | undefined;
    if (spec.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(spec.body);
    }
    const idempotent = isIdempotentGmailRequest(spec.method, spec.path);
    let attempt = 0;
    while (true) {
      let response: FetchedText;
      try {
        // The body is read inside the limiter slot and inside the deadline:
        // headers alone do not finish the call.
        response = await this.limiter.run(
          spec.cost,
          () => fetchTextWithTimeout(this.fetchImpl, url, { method: spec.method, headers, body }, gmailTimeoutMs(spec.method, spec.path), "Gmail"),
          this.priorityRef?.current ?? this.priority,
          gmailCallLabel(spec.path, spec.query?.get("format") ?? null),
          this.quotaKey,
        );
      } catch (error) {
        if (idempotent && attempt < MAX_ATTEMPTS - 1) {
          attempt += 1;
          await this.limiter.sleep(backoffDelayMs(attempt, undefined, this.random));
          continue;
        }
        if (!idempotent) {
          // Keep the transport cause code (ENOTFOUND etc.): it is how the
          // send queue tells "never reached Gmail, safe to retry offline"
          // from an ambiguous dropped connection.
          const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
          const code = typeof cause?.code === "string" ? ` (${cause.code})` : "";
          throw new GmailAPIError(
            0,
            `${error instanceof Error ? error.message : String(error)}${code}${ambiguousHint(spec)}`,
            { ambiguous: true },
          );
        }
        throw error;
      }
      const text = response.text;
      if (response.ok) return text;
      const parsed = parseGoogleError(text, response.status);
      const retryAfterMs =
        parseRetryAfterMs(response.headers) ?? retryAfterFromMessage(parsed.message, this.limiter.now());
      if (shouldRetry(response.status, parsed, attempt, retryAfterMs, idempotent)) {
        attempt += 1;
        const delay = backoffDelayMs(attempt, retryAfterMs, this.random);
        if (isQuotaFailure(response.status, parsed)) {
          // Everyone waits, not just this call. The bucket restarts empty afterwards.
          this.limiter.pauseFor(delay);
        } else {
          await this.limiter.sleep(delay);
        }
        continue;
      }
      const ambiguous = !idempotent && isTransientStatus(response.status);
      throw new GmailAPIError(response.status, `${parsed.message}${ambiguous ? ambiguousHint(spec) : ""}`, {
        retryAfterMs,
        reason: parsed.reason,
        ambiguous,
      });
    }
  }
}

/** What to tell the user when a create may have committed despite the error. */
function ambiguousHint(spec: RequestSpec): string {
  if (spec.path === "users/me/messages/send") {
    return " The message may have gone through — check Sent before resending.";
  }
  if (spec.path === "users/me/drafts") {
    return " The draft may have been created — check Drafts before retrying.";
  }
  return " The change may have gone through — check before retrying.";
}

function fields(value: string): URLSearchParams {
  return new URLSearchParams({ fields: value });
}

/** Trash, Spam, and `in:anywhere` lists are omitted unless this flag is set. */
export function queryNeedsSpamTrash(query: string | undefined): boolean {
  if (!query) return false;
  // Brace/paren/OR forms count (`{in:spam in:trash}`, `(in:spam)`); a negated
  // `-in:spam` does not ask for spam and must not flip the flag on its own.
  return /(?:^|[\s({])in:(?:trash|spam|anywhere)(?=[\s)}]|$)/i.test(query);
}

function nonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function encodeBase64Url(buffer: Buffer): string {
  return buffer.toString("base64").replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

type GoogleErrorEnvelope = {
  error?: {
    message?: string;
    status?: string;
    errors?: { reason?: string; message?: string }[];
    details?: { reason?: string }[];
  };
};

function parseGoogleError(text: string, status: number): { message: string; reason?: string } {
  let message = text || `HTTP ${status}`;
  let reason: string | undefined;
  try {
    const envelope = JSON.parse(text) as GoogleErrorEnvelope;
    if (envelope.error?.message) message = envelope.error.message;
    reason = envelope.error?.errors?.find((entry) => entry.reason)?.reason;
    if (!reason) reason = envelope.error?.details?.find((entry) => entry.reason)?.reason;
    if (!reason && envelope.error?.status === "RESOURCE_EXHAUSTED") {
      reason = "rateLimitExceeded";
    }
    if (!reason && envelope.error?.status === "PERMISSION_DENIED") {
      reason = "insufficientPermissions";
    }
  } catch {
    /* keep text */
  }
  return { message, reason };
}

function parseRetryAfterMs(headers: Headers): number | undefined {
  const raw = headers.get("retry-after")?.trim();
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const when = Date.parse(raw);
  if (Number.isFinite(when)) return Math.max(0, when - Date.now());
  return undefined;
}
