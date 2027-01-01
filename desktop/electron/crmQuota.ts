/**
 * HubSpot and GoHighLevel request queues.
 *
 * Each CRM gets its own Gmail-style limiter: a token bucket, a concurrency
 * cap, an interactive reserve, and a pause when the server returns 429.
 * HubSpot search has a second, stricter bucket (5 requests / second).
 *
 * Limits (HubSpot usage guidelines; HighLevel rate-limit docs):
 *   HubSpot private app, Free/Starter: 100 requests / 10 seconds
 *   HubSpot CRM Search:                5 requests / second / account
 *   GoHighLevel Private Integration:   100 requests / 10 seconds
 *
 * We run at 85% of the lower HubSpot burst so a Free portal stays under
 * the cap. Search stays at 4 / second.
 */

import { timedFetch, type FetchImpl } from "./fetchTimeout.js";
import {
  backoffDelayMs,
  GmailLimiter,
  MAX_ATTEMPTS,
  MAX_INLINE_WAIT_MS,
  Priority,
  realClock,
  type Clock,
  type PriorityValue,
} from "./gmailQuota.js";

export { Priority, type PriorityValue };

export const HUBSPOT_LIMITS = {
  ratePerSec: 8.5,
  burst: 80,
  maxConcurrent: 4,
} as const;

export const HUBSPOT_SEARCH_LIMITS = {
  ratePerSec: 4,
  burst: 4,
  maxConcurrent: 2,
} as const;

export const GOHIGHLEVEL_LIMITS = {
  ratePerSec: 8.5,
  burst: 80,
  maxConcurrent: 4,
} as const;

const HUBSPOT_HOST = "api.hubapi.com";
const GHL_HOST = "services.leadconnectorhq.com";

let hubspotLimiter = new GmailLimiter({ ...HUBSPOT_LIMITS, interactiveReserve: 8 });
let hubspotSearchLimiter = new GmailLimiter({ ...HUBSPOT_SEARCH_LIMITS, interactiveReserve: 1 });
let gohighlevelLimiter = new GmailLimiter({ ...GOHIGHLEVEL_LIMITS, interactiveReserve: 8 });

export function hubspotQueue(): GmailLimiter {
  return hubspotLimiter;
}

export function hubspotSearchQueue(): GmailLimiter {
  return hubspotSearchLimiter;
}

export function gohighlevelQueue(): GmailLimiter {
  return gohighlevelLimiter;
}

/** Tests swap in limiters with a fake clock. */
export function registerCrmLimiters(next: {
  hubspot?: GmailLimiter;
  hubspotSearch?: GmailLimiter;
  gohighlevel?: GmailLimiter;
}): void {
  if (next.hubspot) hubspotLimiter = next.hubspot;
  if (next.hubspotSearch) hubspotSearchLimiter = next.hubspotSearch;
  if (next.gohighlevel) gohighlevelLimiter = next.gohighlevel;
}

export function resetCrmLimiters(clock: Clock = realClock): void {
  hubspotLimiter = new GmailLimiter({ ...HUBSPOT_LIMITS, interactiveReserve: 8, clock });
  hubspotSearchLimiter = new GmailLimiter({ ...HUBSPOT_SEARCH_LIMITS, interactiveReserve: 1, clock });
  gohighlevelLimiter = new GmailLimiter({ ...GOHIGHLEVEL_LIMITS, interactiveReserve: 8, clock });
}

function requestUrl(input: string | URL): URL | null {
  try {
    return new URL(String(input));
  } catch {
    return null;
  }
}

export function isHubSpotApiUrl(input: string | URL): boolean {
  return requestUrl(input)?.host === HUBSPOT_HOST;
}

export function isGoHighLevelApiUrl(input: string | URL): boolean {
  return requestUrl(input)?.host === GHL_HOST;
}

export function isHubSpotSearchPath(input: string | URL): boolean {
  const path = requestUrl(input)?.pathname ?? "";
  return path.includes("/search");
}

export function crmCallLabel(provider: "hubspot" | "gohighlevel", input: string | URL): string {
  const path = requestUrl(input)?.pathname ?? "";
  if (provider === "hubspot") {
    if (path.includes("/search")) return "Searching HubSpot";
    if (path.includes("/files/")) return "Fetching a HubSpot file";
    if (path.includes("/emails")) return "Reading HubSpot email";
    if (path.includes("/contacts")) return "Reading HubSpot contacts";
    if (path.includes("/companies")) return "Reading HubSpot companies";
    if (path.includes("/deals")) return "Reading HubSpot deals";
    return "Calling HubSpot";
  }
  if (path.includes("/conversations")) return "Reading GoHighLevel email";
  if (path.includes("/contacts")) return "Reading GoHighLevel contacts";
  return "Calling GoHighLevel";
}

function methodOf(init?: RequestInit): string {
  return (init?.method ?? "GET").toUpperCase();
}

/** Search and batch reads are POSTs, but they do not create records. */
export function isIdempotentCrmRequest(method: string, input: string | URL): boolean {
  const verb = method.toUpperCase();
  if (verb === "GET" || verb === "PUT" || verb === "PATCH" || verb === "DELETE") return true;
  if (verb !== "POST") return false;
  const path = requestUrl(input)?.pathname ?? "";
  return (
    path.includes("/search") ||
    path.includes("/batch/read") ||
    path.includes("/contacts/search")
  );
}

export function parseRetryAfterMs(headers: Headers, now: number): number | undefined {
  const raw = headers.get("retry-after") ?? headers.get("Retry-After");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const when = Date.parse(raw);
  return Number.isFinite(when) ? Math.max(0, when - now) : undefined;
}

export function isDailyCrmLimit(status: number, body: string): boolean {
  if (status !== 429) return false;
  return /daily limit|policyName"\s*:\s*"DAILY"/i.test(body);
}

function cloneResponse(response: Response, body: string): Response {
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function runThroughQueues<T>(
  provider: "hubspot" | "gohighlevel",
  input: string | URL,
  priority: PriorityValue,
  label: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (provider === "gohighlevel") {
    return gohighlevelLimiter.run(1, fn, priority, label);
  }
  const runGeneral = () => hubspotLimiter.run(1, fn, priority, label);
  if (isHubSpotSearchPath(input)) {
    return hubspotSearchLimiter.run(1, runGeneral, priority, label);
  }
  return runGeneral();
}

/**
 * Queue one CRM HTTP call, retry 429 / 5xx, and pause the whole CRM queue
 * when the server says slow down. Non-API URLs (HubSpot signed file links)
 * skip the queue.
 */
export async function queuedCrmFetch(
  provider: "hubspot" | "gohighlevel",
  input: string | URL,
  init: RequestInit | undefined,
  fetchImpl: FetchImpl = timedFetch,
  priority: PriorityValue = Priority.interactive,
): Promise<Response> {
  const api = provider === "hubspot" ? isHubSpotApiUrl(input) : isGoHighLevelApiUrl(input);
  if (!api) return fetchImpl(input, init);

  const limiter = provider === "hubspot" ? hubspotLimiter : gohighlevelLimiter;
  const method = methodOf(init);
  const idempotent = isIdempotentCrmRequest(method, input);
  const label = crmCallLabel(provider, input);
  let attempt = 0;

  while (true) {
    let response: Response;
    try {
      response = await runThroughQueues(provider, input, priority, label, () => fetchImpl(input, init));
    } catch (error) {
      if (idempotent && attempt < MAX_ATTEMPTS - 1) {
        attempt += 1;
        await limiter.sleep(backoffDelayMs(attempt));
        continue;
      }
      throw error;
    }

    if (response.ok || response.status === 204) return response;

    const body = await response.text().catch(() => "");
    const retryAfterMs = parseRetryAfterMs(response.headers, limiter.now());
    const quota = response.status === 429;
    const transient = response.status === 500 || response.status === 502 || response.status === 503 || response.status === 504;
    const daily = isDailyCrmLimit(response.status, body);
    const canRetry =
      attempt < MAX_ATTEMPTS - 1 &&
      !daily &&
      (quota || (transient && idempotent)) &&
      (retryAfterMs === undefined || retryAfterMs <= MAX_INLINE_WAIT_MS);

    if (!canRetry) return cloneResponse(response, body);

    attempt += 1;
    const delay = backoffDelayMs(attempt, retryAfterMs ?? (quota ? 10_000 : undefined));
    if (quota) {
      limiter.pauseFor(delay);
      if (provider === "hubspot") hubspotSearchLimiter.pauseFor(delay);
    } else {
      await limiter.sleep(delay);
    }
  }
}

export function queuedHubSpotFetch(
  input: string | URL,
  init?: RequestInit,
  fetchImpl: FetchImpl = timedFetch,
): Promise<Response> {
  return queuedCrmFetch("hubspot", input, init, fetchImpl);
}

export function queuedGoHighLevelFetch(
  input: string | URL,
  init?: RequestInit,
  fetchImpl: FetchImpl = timedFetch,
): Promise<Response> {
  return queuedCrmFetch("gohighlevel", input, init, fetchImpl);
}
