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

export async function fetchWithTimeout(
  fetchImpl: FetchImpl,
  input: string | URL,
  init: RequestInit | undefined,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
  label?: string,
): Promise<Response> {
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
    return await fetchImpl(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut) throw new FetchTimeoutError(timeoutMs, label);
    throw error;
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onOuterAbort);
  }
}

/** Convenience for call sites that use the global fetch directly. */
export function timedFetch(
  input: string | URL,
  init?: RequestInit,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
  label?: string,
): Promise<Response> {
  return fetchWithTimeout((url, opts) => fetch(url, opts), input, init, timeoutMs, label);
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
