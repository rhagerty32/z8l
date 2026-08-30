const MAX_PROMPT = 8_000;
const TIMEOUT_MS = 20_000;

export type WebhookPostPayload = {
  url: string;
  header: string;
  key: string;
  threadId: string;
  prompt: string;
};

export type WebhookPostResult = {
  ok: boolean;
  status?: number;
  error?: string;
  /** Header name that was sent — never the secret. */
  header?: string;
};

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

const DEFAULT_HEADER = "X-Api-Key";
const HEADER_TOKEN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const BLOCKED_HEADERS = new Set(["host", "content-length", "transfer-encoding"]);

function stripHeaderName(raw: string): string {
  let name = raw.trim();
  const colon = name.indexOf(":");
  if (colon >= 0) name = name.slice(0, colon).trim();
  return name;
}

function isLegalHeaderName(name: string): boolean {
  return Boolean(name) && name.length <= 64 && HEADER_TOKEN.test(name) && !BLOCKED_HEADERS.has(name.toLowerCase());
}

/** cursor.com, api2.cursor.sh, origin.cursor.com, and other Cursor hosts. */
export function isCursorAutomationUrl(raw: string): boolean {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/\.$/, "");
    return host === "cursor.com" || host.endsWith(".cursor.com") || host === "cursor.sh" || host.endsWith(".cursor.sh");
  } catch {
    return false;
  }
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

function looksLikeCursorSecret(token: string): boolean {
  return /^crsr_[A-Za-z0-9_-]+/.test(token);
}

function authDebugLabel(header: string, value: string): string {
  if (header.toLowerCase() === "authorization" && /^bearer\s+\S/i.test(value)) return "Authorization (Bearer)";
  return header;
}

/**
 * Cursor / Agent Hub hosts always get Authorization: Bearer — leftover X-Api-Key is ignored.
 * Same if the header is Authorization or the secret looks like crsr_ / already-Bearer.
 * Never writes Plugins. Bearer is added once.
 */
export function resolveWebhookAuth(rawHeader: string, rawKey: string, url = ""): { header: string; value: string } {
  const token = webhookSecretToken(rawKey);
  const name = stripHeaderName(rawHeader);
  const typed = isLegalHeaderName(name) ? name : "";
  const useBearer =
    isCursorAutomationUrl(url) || typed.toLowerCase() === "authorization" || looksLikeCursorSecret(token);
  if (useBearer) return { header: "Authorization", value: `Bearer ${token}` };
  return { header: typed || DEFAULT_HEADER, value: token };
}

export async function postJsonWebhook(payload: WebhookPostPayload): Promise<WebhookPostResult> {
  if (!payload || typeof payload !== "object") {
    return { ok: false, error: "Invalid request." };
  }
  const url = typeof payload.url === "string" ? payload.url.trim() : "";
  const parsed = isAllowedUrl(url);
  if (!parsed) return { ok: false, error: "POST to needs a valid http(s) URL." };

  const rawHeader = typeof payload.header === "string" ? payload.header : "";
  const rawKey = typeof payload.key === "string" ? payload.key : "";
  if (!webhookSecretToken(rawKey)) return { ok: false, error: "Key is missing." };
  const { header, value: authValue } = resolveWebhookAuth(rawHeader, rawKey, parsed.toString());
  const sent = authDebugLabel(header, authValue);

  const threadId = typeof payload.threadId === "string" ? payload.threadId.trim() : "";
  if (!threadId) return { ok: false, error: "This thread has no Gmail id yet." };

  const prompt = typeof payload.prompt === "string" ? payload.prompt.trim() : "";
  if (!prompt) return { ok: false, error: "Write a prompt, or pick an example." };
  if (prompt.length > MAX_PROMPT) return { ok: false, error: "Prompt is too long." };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(parsed.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [header]: authValue,
      },
      body: JSON.stringify({ threadId, prompt }),
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) {
      const error =
        response.status === 401
          ? `401 — sent ${sent}. Check the Key in Plugins matches this webhook.`
          : `Grok Bot returned ${response.status} (sent ${sent}).`;
      return { ok: false, status: response.status, error, header: sent };
    }
    return { ok: true, status: response.status, header: sent };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, error: "Grok Bot did not respond in time." };
    }
    return { ok: false, error: "Could not reach Grok Bot. Check the POST to URL." };
  } finally {
    clearTimeout(timer);
  }
}
