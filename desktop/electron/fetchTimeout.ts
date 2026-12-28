/**
 * Every outbound HTTP call gets a deadline. Without one a hung socket stalls
 * sync/send/plugin calls until the OS TCP timeout (~300s), which reads as
 * "the app froze". The abort surfaces as a FetchTimeoutError, which callers
 * already treat as a network failure (retryable for idempotent reads, never
 * silently retried for sends by the Gmail client).
 */

export class FetchTimeoutError extends Error {
  readonly timeoutMs: number;
  constructor(timeoutMs: number, label?: string) {
    super(label ? `${label} timed out after ${Math.round(timeoutMs / 1000)}s` : `Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    this.name = "FetchTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export type FetchImpl = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** Default deadline for a small JSON API call. */
export const DEFAULT_FETCH_TIMEOUT_MS = 30_000;
/** OAuth token exchange / profile: small, and sign-in should fail fast. */
export const OAUTH_FETCH_TIMEOUT_MS = 15_000;
/** Sends and uploads move real bytes; give them room without hanging forever. */
export const UPLOAD_FETCH_TIMEOUT_MS = 120_000;

/**
 * Run a fetch under one deadline that also covers `consume`. Response headers
 * arriving is not the call finishing: a body that stalls after the headers
 * would otherwise hang forever (the timer used to clear at the headers), and
 * for Gmail it would also escape the quota limiter's concurrency slot.
 */
export async function fetchAndConsumeWithTimeout<T>(
  fetchImpl: FetchImpl,
  input: string | URL,
  init: RequestInit | undefined,
  timeoutMs: number,
  label: string | undefined,
  consume: (response: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const outer = init?.signal;
  if (outer?.aborted) throw outer.reason ?? new Error("Aborted");
  const onOuterAbort = () => controller.abort(outer?.reason);
  outer?.addEventListener("abort", onOuterAbort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new FetchTimeoutError(timeoutMs, label));
  }, timeoutMs);
  timer.unref?.();
  try {
    const response = await fetchImpl(input, { ...init, signal: controller.signal });
    return await consume(response);
  } catch (error) {
    if (timedOut) throw new FetchTimeoutError(timeoutMs, label);
    throw error;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onOuterAbort);
  }
}

export async function fetchWithTimeout(
  fetchImpl: FetchImpl,
  input: string | URL,
  init: RequestInit | undefined,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
  label?: string,
): Promise<Response> {
  return fetchAndConsumeWithTimeout(fetchImpl, input, init, timeoutMs, label, async (response) => response);
}

/** A response whose body has already been read, inside the deadline. */
export type FetchedText = {
  status: number;
  ok: boolean;
  headers: Headers;
  text: string;
};

/**
 * Fetch and read the whole body as text under one deadline. Callers that hold
 * a limiter slot across this call keep holding it until the body lands, so a
 * stalled body can neither hang sync nor free the slot early.
 */
export async function fetchTextWithTimeout(
  fetchImpl: FetchImpl,
  input: string | URL,
  init: RequestInit | undefined,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
  label?: string,
): Promise<FetchedText> {
  return fetchAndConsumeWithTimeout(fetchImpl, input, init, timeoutMs, label, async (response) => ({
    status: response.status,
    ok: response.ok,
    headers: response.headers,
    text: await response.text(),
  }));
}

/**
 * Convenience for call sites that use the global fetch directly.
 * WARNING: the deadline covers only until the response headers land. A body
 * read after this resolves (`response.text()` / `.json()`) is unbounded — a
 * stalled body hangs the caller forever. Prefer `timedFetchText` whenever
 * the body is read; keep this only for streaming/large downloads the caller
 * consumes incrementally under its own deadline.
 */
export function timedFetch(
  input: string | URL,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
  label?: string,
): Promise<Response> {
  return fetchWithTimeout((url, opts) => fetch(url, opts), input, init, timeoutMs, label);
}

/** Global-fetch convenience whose deadline covers the whole body read. */
export function timedFetchText(
  input: string | URL,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
  label?: string,
): Promise<FetchedText> {
  return fetchTextWithTimeout((url, opts) => fetch(url, opts), input, init, timeoutMs, label);
}

/**
 * Deadline for one Gmail REST call, by shape: attachment downloads and sends
 * carry megabytes, everything else is a small JSON round trip.
 */
export function gmailTimeoutMs(method: string, path: string): number {
  if (path.includes("/attachments/")) return UPLOAD_FETCH_TIMEOUT_MS;
  if (method === "POST" && (path.endsWith("/send") || path.includes("/messages/send"))) {
    return UPLOAD_FETCH_TIMEOUT_MS;
  }
  if (method === "GET") return DEFAULT_FETCH_TIMEOUT_MS;
  return 45_000;
}
