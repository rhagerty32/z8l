import { timedFetch } from "./fetchTimeout.js";
const MAX_PROMPT = 8_000;
const TIMEOUT_MS = 20_000;

/** What the Send test button posts. No thread: the bot is only asked to say it worked. */
export const WEBHOOK_TEST_PROMPT =
  "This is a test from z8l, not a real email. There is no thread to open. Please reply to me that it worked.";

export type WebhookPostPayload = {
  url: string;
  key: string;
  /** `test` posts the fixed test message and needs no thread. */
  kind?: "send" | "test";
  threadId?: string;
  prompt?: string;
};

export type WebhookFailure = "invalid" | "auth" | "not-found" | "paused" | "rate-limit" | "server" | "timeout" | "network";

export type WebhookPostResult = {
  ok: boolean;
  status?: number;
  error?: string;
  /** Why it failed. Never carries the key. */
  failure?: WebhookFailure;
};

type FetchLike = (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>;

function isAllowedUrl(raw: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  return parsed;
}

/** Strip quotes, `Authorization:`, and repeated `Bearer` so a pasted secret is just the token. */
export function webhookSecretToken(rawKey: string): string {
  let key = rawKey.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim();
  }
  key = key.replace(/^authorization\s*:\s*/i, "").trim();
  while (/^bearer\s+/i.test(key)) {
    key = key.replace(/^bearer\s+/i, "").trim();
  }
  return key;
}

/** Grok Bot routine webhooks authenticate with `Authorization: Bearer <key>`. Bearer is added once. */
export function bearerHeader(rawKey: string): string {
  return `Bearer ${webhookSecretToken(rawKey)}`;
}

function failureFor(status: number): { failure: WebhookFailure; error: string } {
  if (status === 401 || status === 403) {
    return { failure: "auth", error: `${status}: the key was rejected. Copy the key again from the routine in Grok Bot.` };
  }
  if (status === 404) {
    return { failure: "not-found", error: "404: no webhook at that URL. Copy the URL again from the routine in Grok Bot." };
  }
  if (status === 400) {
    return { failure: "paused", error: "400: Grok Bot refused it. The routine may be paused. Turn it Active in Grok Bot." };
  }
  if (status === 429) return { failure: "rate-limit", error: "429: too many requests. Try again in a minute." };
  if (status >= 500) return { failure: "server", error: `${status}: Grok Bot had a problem. Try again in a minute.` };
  return { failure: "server", error: `Grok Bot returned ${status}.` };
}

export async function postJsonWebhook(
  payload: WebhookPostPayload,
  fetchImpl: FetchLike = timedFetch as unknown as FetchLike,
): Promise<WebhookPostResult> {
  if (!payload || typeof payload !== "object") {
    return { ok: false, failure: "invalid", error: "Invalid request." };
  }
  const url = typeof payload.url === "string" ? payload.url.trim() : "";
  const parsed = isAllowedUrl(url);
  if (!parsed) return { ok: false, failure: "invalid", error: "Webhook URL needs to be a valid http(s) address." };

  const rawKey = typeof payload.key === "string" ? payload.key : "";
  if (!webhookSecretToken(rawKey)) return { ok: false, failure: "invalid", error: "Key is missing." };

  let body: Record<string, unknown>;
  if (payload.kind === "test") {
    body = { test: true, prompt: WEBHOOK_TEST_PROMPT };
  } else {
    const threadId = typeof payload.threadId === "string" ? payload.threadId.trim() : "";
    if (!threadId) return { ok: false, failure: "invalid", error: "This thread has no Gmail id yet." };
    const prompt = typeof payload.prompt === "string" ? payload.prompt.trim() : "";
    if (!prompt) return { ok: false, failure: "invalid", error: "Write a prompt, or pick an option." };
    if (prompt.length > MAX_PROMPT) return { ok: false, failure: "invalid", error: "Prompt is too long." };
    body = { threadId, prompt };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(parsed.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: bearerHeader(rawKey),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) return { ok: false, status: response.status, ...failureFor(response.status) };
    return { ok: true, status: response.status };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, failure: "timeout", error: "Grok Bot did not answer in time. Check the URL and your connection." };
    }
    return { ok: false, failure: "network", error: "Could not reach Grok Bot. Check the URL and your connection." };
  } finally {
    clearTimeout(timer);
  }
}
