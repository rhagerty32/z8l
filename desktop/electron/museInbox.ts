import { bearerHeader, webhookSecretToken } from "./webhook.js";
import { timedFetch } from "./fetchTimeout.js";

const TIMEOUT_MS = 20_000;
const MAX_PROMPT = 8_000;

export const MUSE_TEST_PROMPT =
  "This is a test from z8l, not a real email. There is no thread to open. Please reply to me that it worked.";

export type MuseOpenResult = {
  ok: boolean;
  watchUrl?: string;
  jobsUrl?: string;
  ackUrl?: string;
  key?: string;
  error?: string;
};

/** Cached thread context for fast jobs; validated/capped server-side too. */
export type MuseThreadContextPayload = {
  subject: string;
  participants: string[];
  messages: { from: string; sentAt?: string; text: string }[];
  summary?: string;
};

export type MusePostPayload = {
  jobsUrl: string;
  key: string;
  kind?: "send" | "test" | "composer-draft" | "muse-summary";
  threadId?: string;
  prompt?: string;
  /** Only for composer-draft / muse-summary, and only when the user opted in. */
  context?: MuseThreadContextPayload;
};

export type MusePostResult = {
  ok: boolean;
  id?: string;
  status?: number;
  error?: string;
  failure?: "invalid" | "auth" | "not-found" | "rate-limit" | "server" | "timeout" | "network";
};

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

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

function failureFor(status: number): Pick<MusePostResult, "failure" | "error"> {
  if (status === 401 || status === 403) {
    return { failure: "auth", error: `${status}: the key was rejected. Create the inbox again in plugin settings.` };
  }
  if (status === 404) {
    return { failure: "not-found", error: "404: no Muse inbox at that URL. Create the inbox again in plugin settings." };
  }
  if (status === 429) return { failure: "rate-limit", error: "429: too many jobs waiting. Let Muse catch up, then try again." };
  if (status >= 500) return { failure: "server", error: `${status}: the Muse inbox had a problem. Try again in a minute.` };
  return { failure: "server", error: `The Muse inbox returned ${status}.` };
}

export async function openMuseInbox(fetchImpl: FetchLike = timedFetch as FetchLike): Promise<MuseOpenResult> {
  const { relayConfig } = await import("./config.js");
  const { validAccessToken } = await import("./oauth.js");
  const relay = relayConfig.get();
  if (!relay) return { ok: false, error: "Muse needs the Supabase URL in desktop/.env." };
  let token: string;
  try {
    token = await validAccessToken();
  } catch {
    return { ok: false, error: "Sign in with Google, then create the Muse inbox." };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${relay.functionsUrl}/muse-inbox/open`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: relay.anonKey,
        "Content-Type": "application/json",
      },
      body: "{}",
      signal: controller.signal,
    });
    const payload = (await response.json().catch(() => null)) as
      | { watchUrl?: string; jobsUrl?: string; ackUrl?: string; key?: string; error?: string }
      | null;
    if (!response.ok) {
      return { ok: false, error: payload?.error ?? `Could not create the Muse inbox (${response.status}).` };
    }
    if (!payload?.watchUrl || !payload.jobsUrl || !payload.ackUrl || !payload.key) {
      return { ok: false, error: "The Muse inbox did not return a watch URL." };
    }
    return { ok: true, watchUrl: payload.watchUrl, jobsUrl: payload.jobsUrl, ackUrl: payload.ackUrl, key: payload.key };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, error: "The Muse inbox did not answer in time." };
    }
    return { ok: false, error: "Could not reach the Muse inbox. Deploy muse-inbox, then try again." };
  } finally {
    clearTimeout(timer);
  }
}

export async function postMuseJob(payload: MusePostPayload, fetchImpl: FetchLike = timedFetch as FetchLike): Promise<MusePostResult> {
  const url = typeof payload.jobsUrl === "string" ? payload.jobsUrl.trim() : "";
  const parsed = isAllowedUrl(url);
  if (!parsed) return { ok: false, failure: "invalid", error: "Muse jobs URL needs to be a valid http(s) address." };
  const rawKey = typeof payload.key === "string" ? payload.key : "";
  if (!webhookSecretToken(rawKey)) return { ok: false, failure: "invalid", error: "Key is missing." };

  let body: Record<string, unknown>;
  if (payload.kind === "test") {
    body = { test: true, prompt: MUSE_TEST_PROMPT };
  } else {
    const threadId = typeof payload.threadId === "string" ? payload.threadId.trim() : "";
    if (!threadId) return { ok: false, failure: "invalid", error: "This thread has no Gmail id yet." };
    const prompt = typeof payload.prompt === "string" ? payload.prompt.trim() : "";
    if (!prompt) return { ok: false, failure: "invalid", error: "Write a prompt, or pick an option." };
    if (prompt.length > MAX_PROMPT) return { ok: false, failure: "invalid", error: "Prompt is too long." };
    if (payload.kind === "composer-draft" || payload.kind === "muse-summary") {
      body = { threadId, prompt, kind: payload.kind };
      if (payload.context && JSON.stringify(payload.context).length <= 12_000) {
        body.context = payload.context;
      }
    } else {
      body = { threadId, prompt };
    }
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
    const data = (await response.json().catch(() => null)) as { id?: string } | null;
    if (!response.ok) return { ok: false, status: response.status, ...failureFor(response.status) };
    return { ok: true, status: response.status, id: typeof data?.id === "string" ? data.id : undefined };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, failure: "timeout", error: "The Muse inbox did not answer in time." };
    }
    return { ok: false, failure: "network", error: "Could not reach the Muse inbox. Check the URL and your connection." };
  } finally {
    clearTimeout(timer);
  }
}

export type MuseResultPayload = { jobsUrl: string; key: string; id: string };
export type MuseResultResult = {
  ok: boolean;
  status?: "pending" | "streaming" | "done";
  text?: string;
  partialText?: string;
  error?: string;
  failure?: MusePostResult["failure"];
};

/** Poll one composer-draft job. The result URL sits beside the jobs URL. */
export async function pollMuseResult(
  payload: MuseResultPayload,
  fetchImpl: FetchLike = timedFetch as FetchLike,
): Promise<MuseResultResult> {
  const parsed = isAllowedUrl(typeof payload.jobsUrl === "string" ? payload.jobsUrl.trim() : "");
  if (!parsed) return { ok: false, failure: "invalid", error: "Muse jobs URL needs to be a valid http(s) address." };
  const rawKey = typeof payload.key === "string" ? payload.key : "";
  if (!webhookSecretToken(rawKey)) return { ok: false, failure: "invalid", error: "Key is missing." };
  const id = typeof payload.id === "string" ? payload.id.trim() : "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, failure: "invalid", error: "Job id is missing." };
  const url = new URL(parsed.toString());
  url.pathname = url.pathname.replace(/\/jobs\/?$/, `/result/${id}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetchImpl(url.toString(), {
      method: "GET",
      headers: { Authorization: `Bearer ${rawKey}` },
      signal: controller.signal,
      redirect: "error",
    });
    const data = (await response.json().catch(() => null)) as
      | { status?: string; text?: string; partial_text?: string; partialText?: string }
      | null;
    if (!response.ok) return { ok: false, ...failureFor(response.status) };
    if (data?.status === "done" && typeof data.text === "string") {
      return { ok: true, status: "done", text: data.text };
    }
    const partialText =
      typeof data?.partial_text === "string" ? data.partial_text
      : typeof data?.partialText === "string" ? data.partialText
      : undefined;
    if (data?.status === "streaming" && partialText) {
      return { ok: true, status: "streaming", partialText };
    }
    return { ok: true, status: "pending" };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, failure: "timeout", error: "The Muse inbox did not answer in time." };
    }
    return { ok: false, failure: "network", error: "Could not reach the Muse inbox. Check the URL and your connection." };
  } finally {
    clearTimeout(timer);
  }
}
