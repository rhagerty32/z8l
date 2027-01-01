import { fetchTextWithTimeout, type FetchImpl } from "../fetchTimeout.js";
import { AiProviderError, type AiErrorCode } from "./types.js";
import { redactAiText } from "./redact.js";

const TEST_TIMEOUT_MS = 20_000;
const COMPLETE_TIMEOUT_MS = 60_000;
const SUGGEST_TIMEOUT_MS = 12_000;

export type AiFetch = FetchImpl;

const QUOTA = /insufficient[_ ]quota|billing|credit|payment[_ ]required|spend[_ ]limit/i;
const INVALID = /invalid[_ ]api[_ ]key|incorrect api key|authentication|unauthorized|api key not valid|invalid[_ ]key/i;
const RATE = /rate[_ ]limit|too many requests|overloaded/i;
const MODEL = /model[_ ]not[_ ]found|does not exist|unknown model|not available|model .* not/i;

export function mapProviderHttpError(status: number, body: string): AiProviderError {
  const text = redactAiText(body || "");
  if (/subscription_sharing_user_not_eligible/.test(text)) {
    return new AiProviderError(
      "not_eligible",
      "This ChatGPT account can’t use the plan in z8l.",
      "Use Codex or paste an API key instead.",
    );
  }
  if (/subscription_sharing_usage_limit_exceeded/.test(text)) {
    return new AiProviderError(
      "usage_limit",
      "Usage limit reached.",
      "Review this app’s limit in ChatGPT settings, or use Codex or an API key.",
    );
  }
  if (status === 401 || INVALID.test(text)) {
    return new AiProviderError(
      "invalid_key",
      "That API key isn’t valid.",
      "Double-check the key, or create a new one from the provider’s key page.",
    );
  }
  if (status === 402 || status === 403 && QUOTA.test(text) || QUOTA.test(text)) {
    return new AiProviderError(
      "no_billing",
      "This key has no billing or credits left.",
      "Add billing or credits on the provider’s account page, then try again.",
    );
  }
  if (status === 429 || RATE.test(text)) {
    return new AiProviderError(
      "rate_limited",
      "The provider asked us to slow down.",
      "Wait a moment, then try again. If it keeps happening, check your plan’s rate limit.",
    );
  }
  if (status === 404 || MODEL.test(text)) {
    return new AiProviderError(
      "model_unavailable",
      "That model isn’t available on this account.",
      "Pick another model, or check that this key’s plan includes it.",
    );
  }
  if (status === 0 || status >= 500) {
    return new AiProviderError(
      "network",
      "Couldn’t reach the provider.",
      "Check your connection and try again.",
    );
  }
  return new AiProviderError("unknown", "The provider returned an error.", "Try again in a moment.");
}

export function errorFromUnknown(error: unknown): AiProviderError {
  if (error instanceof AiProviderError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/timed out|timeout|ECONN|ENOTFOUND|network/i.test(message)) {
    return new AiProviderError("network", "Couldn’t reach the provider.", "Check your connection and try again.");
  }
  return new AiProviderError("unknown", redactAiText(message) || "Something went wrong.", "Try again in a moment.");
}

export function toTestResult(error: unknown): { ok: false; code: AiErrorCode; message: string; fix: string } {
  const mapped = errorFromUnknown(error);
  return { ok: false, code: mapped.code, message: mapped.message, fix: mapped.fix };
}

export async function jsonFetch<T>(
  fetchImpl: AiFetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  label: string,
): Promise<T> {
  const response = await fetchTextWithTimeout(fetchImpl, url, init, timeoutMs, label);
  if (!response.ok) {
    throw mapProviderHttpError(response.status, response.text);
  }
  const text = response.text;
  if (!text.trim()) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new AiProviderError("unknown", "The provider sent a response we couldn’t read.", "Try again in a moment.");
  }
}

export function timeoutForMode(mode: "draft" | "suggest" | "summary" | "test"): number {
  if (mode === "suggest") return SUGGEST_TIMEOUT_MS;
  if (mode === "test") return TEST_TIMEOUT_MS;
  return COMPLETE_TIMEOUT_MS;
}

export function allowedAiUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "platform.openai.com" ||
      host === "console.anthropic.com" ||
      host === "aistudio.google.com" ||
      host === "auth.openai.com" ||
      host === "chatgpt.com" ||
      host === "claude.ai" ||
      host === "claude.com" ||
      host === "anthropic.com" ||
      host.endsWith(".openai.com") ||
      host.endsWith(".anthropic.com") ||
      host.endsWith(".claude.ai") ||
      host.endsWith(".claude.com") ||
      host === "cursor.com" ||
      host.endsWith(".cursor.com") ||
      host === "accounts.google.com"
    );
  } catch {
    return false;
  }
}
