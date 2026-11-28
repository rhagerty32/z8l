import type { Clock } from "./gmailQuota.js";

/**
 * Minimal Cloud Pub/Sub REST client for one pull subscription.
 * Gmail publishes `{"emailAddress","historyId"}` to the topic; we pull and ack here.
 * It authenticates as the signed-in user (scope `https://www.googleapis.com/auth/pubsub`),
 * so a desktop app needs no public endpoint and no service-account key.
 */

export class PubSubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(`Pub/Sub error (${status}): ${message}`);
    this.name = "PubSubError";
  }

  get isAuth(): boolean {
    return this.status === 401;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }

  get isPermission(): boolean {
    return this.status === 403;
  }
}

export type PubSubReceived = {
  ackId: string;
  message?: { data?: string; messageId?: string; publishTime?: string };
};

export type GmailNotification = { emailAddress: string; historyId: string };

const API = "https://pubsub.googleapis.com/v1/";
const SUBSCRIPTION_RE = /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/subscriptions\/[A-Za-z][\w.~+%-]{2,254}$/;
const TOPIC_RE = /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/topics\/[A-Za-z][\w.~+%-]{2,254}$/;

export function isValidSubscriptionName(name: string): boolean {
  return SUBSCRIPTION_RE.test(name);
}

export function isValidTopicName(name: string): boolean {
  return TOPIC_RE.test(name);
}

/** Pub/Sub JSON carries `data` as standard base64; accept URL-safe too. */
export function decodeGmailNotification(data: string | undefined): GmailNotification | null {
  if (!data) return null;
  try {
    const json = JSON.parse(Buffer.from(data.replaceAll("-", "+").replaceAll("_", "/"), "base64").toString("utf8")) as {
      emailAddress?: unknown;
      historyId?: unknown;
    };
    const historyId = typeof json.historyId === "number" ? String(json.historyId) : json.historyId;
    if (typeof json.emailAddress !== "string" || typeof historyId !== "string" || !/^\d+$/.test(historyId)) {
      return null;
    }
    return { emailAddress: json.emailAddress, historyId };
  } catch {
    return null;
  }
}

/** History ids are unsigned 64-bit decimals. Compare as BigInt, never as numbers. */
export function compareHistoryIds(a: string, b: string): number {
  try {
    const x = BigInt(a || "0");
    const y = BigInt(b || "0");
    return x < y ? -1 : x > y ? 1 : 0;
  } catch {
    return 0;
  }
}

export type PubSubPullOptions = {
  getToken: (forceRefresh?: boolean) => Promise<string>;
  fetchImpl?: typeof fetch;
  /** The server holds an empty pull open; this is only the client's upper bound. */
  pullTimeoutMs?: number;
  clock?: Clock;
};

export class PubSubPullClient {
  private readonly fetchImpl: typeof fetch;
  private readonly pullTimeoutMs: number;

  constructor(
    readonly subscription: string,
    private readonly options: PubSubPullOptions,
  ) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.pullTimeoutMs = options.pullTimeoutMs ?? 90_000;
  }

  async pull(signal?: AbortSignal, maxMessages = 10): Promise<PubSubReceived[]> {
    const timeout = AbortSignal.timeout(this.pullTimeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let body: { receivedMessages?: PubSubReceived[] };
    try {
      body = await this.call(`${this.subscription}:pull`, { maxMessages }, combined);
    } catch (error) {
      if (timeout.aborted && !signal?.aborted) return [];
      throw error;
    }
    return body.receivedMessages ?? [];
  }

  async ack(ackIds: string[]): Promise<void> {
    if (ackIds.length === 0) return;
    await this.call(`${this.subscription}:acknowledge`, { ackIds });
  }

  private async call<T>(path: string, body: unknown, signal?: AbortSignal, retried = false): Promise<T> {
    const token = await this.options.getToken(retried);
    const response = await this.fetchImpl(API + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const text = await response.text();
    if (response.ok) return (text ? JSON.parse(text) : {}) as T;
    if (response.status === 401 && !retried) return this.call(path, body, signal, true);
    let message = text;
    try {
      message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? text;
    } catch {
      /* keep text */
    }
    throw new PubSubError(response.status, message || `HTTP ${response.status}`);
  }
}
