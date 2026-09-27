import type { GmailLabel } from "./types.js";

const QUOTA_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"]);
const QUOTA_MESSAGE = /quota exceeded|units per minute|rate.?limit/i;
const MAX_SEND_ATTEMPTS = 5;
const MIN_REQUEST_GAP_MS = 80;
const tokenQueues = new Map<string, TokenRequestQueue>();

export function isGmailQuotaStatus(
  status: number,
  parsed: { message: string; reason?: string },
): boolean {
  if (status === 429) return true;
  if (status !== 403) return false;
  if (parsed.reason && QUOTA_REASONS.has(parsed.reason)) return true;
  return QUOTA_MESSAGE.test(parsed.message);
}

export function shouldRetryGmailRequest(
  status: number,
  parsed: { message: string; reason?: string },
  attempt: number,
  retryAfterMs?: number,
): boolean {
  if (attempt >= MAX_SEND_ATTEMPTS) return false;
  if (status === 429 || status === 503) {
    const longBackoff = retryAfterMs !== undefined && retryAfterMs >= 10_000;
    return !longBackoff;
  }
  // Quota 403s are handled by SyncWorker backoff. Retrying here holds the
  // request lock for ~15s, burns more quota, and makes Resync look dead.
  if (status === 403 && isGmailQuotaStatus(status, parsed)) return false;
  return false;
}

export function gmailRetryBackoffMs(attempt: number, retryAfterMs?: number): number {
  if (retryAfterMs !== undefined && retryAfterMs > 0) {
    return retryAfterMs + jitterMs(Math.min(500, retryAfterMs * 0.1));
  }
  const base = 1000 * 2 ** Math.max(0, attempt - 1);
  return base + jitterMs(base * 0.25);
}

class TokenRequestQueue {
  private tail: Promise<void> = Promise.resolve();
  private lastAt = 0;

  constructor(private readonly minGapMs: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    const prior = this.tail;
    let release!: () => void;
    this.tail = new Promise((resolve) => {
      release = resolve;
    });
    await prior;
    const wait = this.lastAt + this.minGapMs - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      return await fn();
    } finally {
      this.lastAt = Date.now();
      release();
    }
  }
}

function queueForToken(token: string): TokenRequestQueue {
  let queue = tokenQueues.get(token);
  if (!queue) {
    queue = new TokenRequestQueue(MIN_REQUEST_GAP_MS);
    tokenQueues.set(token, queue);
  }
  return queue;
}

export class GmailAPIError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;
  readonly reason?: string;

  constructor(status: number, message: string, extras: { retryAfterMs?: number; reason?: string } = {}) {
    super(status ? `Gmail API error (${status}): ${message}` : message);
    this.name = "GmailAPIError";
    this.status = status;
    this.retryAfterMs = extras.retryAfterMs;
    this.reason = extras.reason;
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

export type GmailThreadDetail = "metadata" | "full";

export type GmailThreadPage = {
  ids: string[];
  nextPageToken?: string;
};

export type GmailProfile = {
  emailAddress?: string;
  historyId?: string;
};

export type GmailHeader = { name: string; value: string };
export type GmailBody = { size?: number; data?: string; attachmentId?: string };
export type GmailPayload = {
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
  labelsAdded?: { message?: GmailHistoryMessageRef }[];
  labelsRemoved?: { message?: GmailHistoryMessageRef }[];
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

const UA = "z8l/0.1";

export class GmailAPIClient {
  constructor(private accessToken: string) {}

  profile(): Promise<GmailProfile> {
    return this.get("users/me/profile");
  }

  async threadPage(args: {
    query?: string;
    labelIds?: string[];
    maxResults?: number;
    pageToken?: string;
  }): Promise<GmailThreadPage> {
    const items = new URLSearchParams();
    items.set("maxResults", String(Math.min(100, Math.max(1, args.maxResults ?? 50))));
    const query = args.query?.trim();
    if (query) items.set("q", query);
    for (const label of args.labelIds ?? []) items.append("labelIds", label);
    if (args.pageToken) items.set("pageToken", args.pageToken);
    const page = await this.get<{ threads?: { id: string }[]; nextPageToken?: string }>(
      "users/me/threads",
      items,
    );
    return {
      ids: page.threads?.map((t) => t.id) ?? [],
      nextPageToken: page.nextPageToken,
    };
  }

  thread(id: string, detail: GmailThreadDetail = "full"): Promise<GmailThread> {
    const items = new URLSearchParams();
    if (detail === "full") {
      items.set("format", "full");
      return this.get(`users/me/threads/${encodeURIComponent(id)}`, items);
    }
    items.set("format", "metadata");
    for (const header of ["From", "To", "Cc", "Subject", "Date", "Message-ID", "References", "In-Reply-To"]) {
      items.append("metadataHeaders", header);
    }
    return this.get(`users/me/threads/${encodeURIComponent(id)}`, items);
  }

  async threadIfExists(id: string, detail: GmailThreadDetail = "full"): Promise<GmailThread | null> {
    try {
      return await this.thread(id, detail);
    } catch (error) {
      if (error instanceof GmailAPIError && error.isNotFound) return null;
      throw error;
    }
  }

  async history(startHistoryId: string): Promise<{ records: GmailHistoryRecord[]; historyId: string }> {
    const records: GmailHistoryRecord[] = [];
    let pageToken: string | undefined;
    let latest = startHistoryId;
    while (true) {
      const items = new URLSearchParams();
      items.set("startHistoryId", startHistoryId);
      items.set("maxResults", "500");
      for (const type of ["messageAdded", "messageDeleted", "labelAdded", "labelRemoved"]) {
        items.append("historyTypes", type);
      }
      if (pageToken) items.set("pageToken", pageToken);
      const page = await this.get<{
        history?: GmailHistoryRecord[];
        nextPageToken?: string;
        historyId?: string;
      }>("users/me/history", items);
      records.push(...(page.history ?? []));
      if (page.historyId) latest = page.historyId;
      pageToken = page.nextPageToken;
      if (!pageToken) break;
    }
    return { records, historyId: latest };
  }

  async modifyThread(id: string, addLabelIds: string[] = [], removeLabelIds: string[] = []): Promise<void> {
    await this.post(`users/me/threads/${encodeURIComponent(id)}/modify`, {
      addLabelIds: addLabelIds.length ? addLabelIds : undefined,
      removeLabelIds: removeLabelIds.length ? removeLabelIds : undefined,
    });
  }

  async trashThread(id: string): Promise<void> {
    await this.post(`users/me/threads/${encodeURIComponent(id)}/trash`, {});
  }

  attachment(messageId: string, attachmentId: string): Promise<{ size?: number; data?: string }> {
    return this.get(
      `users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    );
  }

  async listUserLabels(): Promise<GmailLabel[]> {
    const page = await this.get<{
      labels?: {
        id?: string;
        name?: string;
        type?: string;
        color?: { textColor?: string; backgroundColor?: string };
      }[];
    }>("users/me/labels");
    return (page.labels ?? [])
      .flatMap((label) => {
        if (!label.id || !label.name) return [];
        if ((label.type ?? "user") !== "user") return [];
        const background = label.color?.backgroundColor;
        return [
          {
            id: label.id,
            name: label.name,
            type: label.type ?? "user",
            color: background
              ? { backgroundColor: background, textColor: label.color?.textColor ?? "#ffffff" }
              : undefined,
          },
        ];
      })
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }

  sendMessage(rfc822: Buffer, threadId?: string): Promise<GmailSentMessage> {
    const body: { raw: string; threadId?: string } = { raw: encodeBase64Url(rfc822) };
    const id = threadId?.trim();
    if (id) body.threadId = id;
    return this.post<GmailSentMessage>("users/me/messages/send", body);
  }

  createDraft(rfc822: Buffer, threadId?: string): Promise<GmailDraft> {
    const message: { raw: string; threadId?: string } = { raw: encodeBase64Url(rfc822) };
    const id = threadId?.trim();
    if (id) message.threadId = id;
    return this.post<GmailDraft>("users/me/drafts", { message });
  }

  updateDraft(draftId: string, rfc822: Buffer, threadId?: string): Promise<GmailDraft> {
    const message: { raw: string; threadId?: string } = { raw: encodeBase64Url(rfc822) };
    const thread = threadId?.trim();
    if (thread) message.threadId = thread;
    return this.put<GmailDraft>(`users/me/drafts/${encodeURIComponent(draftId)}`, { id: draftId, message });
  }

  deleteDraft(draftId: string): Promise<void> {
    const id = draftId.trim();
    if (!id) return Promise.resolve();
    return this.del(`users/me/drafts/${encodeURIComponent(id)}`);
  }

  private async get<T>(path: string, items?: URLSearchParams): Promise<T> {
    const url = new URL(`https://gmail.googleapis.com/gmail/v1/${path}`);
    if (items) url.search = items.toString();
    const request = new Request(url, {
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "User-Agent": UA,
      },
    });
    const data = await this.send(request);
    return JSON.parse(data) as T;
  }

  private async del(path: string): Promise<void> {
    const url = `https://gmail.googleapis.com/gmail/v1/${path}`;
    const request = new Request(url, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "User-Agent": UA,
      },
    });
    await this.send(request);
  }

  private async put<T = void>(path: string, body: unknown): Promise<T> {
    const url = `https://gmail.googleapis.com/gmail/v1/${path}`;
    const request = new Request(url, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json",
        "User-Agent": UA,
      },
      body: JSON.stringify(body),
    });
    const text = await this.send(request);
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  }

  private async post<T = void>(path: string, body: unknown): Promise<T> {
    const url = `https://gmail.googleapis.com/gmail/v1/${path}`;
    const request = new Request(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/json",
        "User-Agent": UA,
      },
      body: JSON.stringify(body),
    });
    const text = await this.send(request);
    if (!text) return undefined as T;
    return JSON.parse(text) as T;
  }

  private async send(request: Request): Promise<string> {
    return queueForToken(this.accessToken).run(async () => {
      let attempt = 0;
      while (true) {
        const response = await fetch(request.clone());
        const text = await response.text();
        if (response.ok) return text;
        const retryAfterMs = parseRetryAfterMs(response);
        const parsed = parseGoogleError(text, response.status);
        if (shouldRetryGmailRequest(response.status, parsed, attempt, retryAfterMs)) {
          attempt += 1;
          await sleep(gmailRetryBackoffMs(attempt, retryAfterMs));
          continue;
        }
        throw new GmailAPIError(response.status, parsed.message, {
          retryAfterMs,
          reason: parsed.reason,
        });
      }
    });
  }
}

function encodeBase64Url(buffer: Buffer): string {
  return buffer.toString("base64").replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

type GoogleErrorEnvelope = {
  error?: {
    message?: string;
    status?: string;
    errors?: { reason?: string; message?: string }[];
  };
};

function parseGoogleError(text: string, status: number): { message: string; reason?: string } {
  let message = text || `HTTP ${status}`;
  let reason: string | undefined;
  try {
    const envelope = JSON.parse(text) as GoogleErrorEnvelope;
    if (envelope.error?.message) message = envelope.error.message;
    reason = envelope.error?.errors?.find((entry) => entry.reason)?.reason;
    if (!reason && envelope.error?.status === "RESOURCE_EXHAUSTED") {
      reason = "rateLimitExceeded";
    }
  } catch {
    /* keep text */
  }
  return { message, reason };
}

function parseRetryAfterMs(response: Response): number | undefined {
  const raw = response.headers.get("retry-after")?.trim();
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const when = Date.parse(raw);
  if (Number.isFinite(when)) return Math.max(0, when - Date.now());
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jitterMs(max: number): number {
  if (max <= 0) return 0;
  return Math.floor(Math.random() * max);
}
