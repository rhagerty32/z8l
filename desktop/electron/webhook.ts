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

function headerName(raw: string): string | null {
  const name = raw.trim();
  if (!name || name.length > 64) return null;
  if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name)) return null;
  const lower = name.toLowerCase();
  if (lower === "host" || lower === "content-length" || lower === "transfer-encoding") return null;
  return name;
}

export async function postJsonWebhook(payload: WebhookPostPayload): Promise<WebhookPostResult> {
  if (!payload || typeof payload !== "object") {
    return { ok: false, error: "Invalid request." };
  }
  const url = typeof payload.url === "string" ? payload.url.trim() : "";
  const parsed = isAllowedUrl(url);
  if (!parsed) return { ok: false, error: "POST to needs a valid http(s) URL." };

  const header = headerName(typeof payload.header === "string" ? payload.header : "");
  if (!header) return { ok: false, error: "Header name is missing or invalid." };

  const key = typeof payload.key === "string" ? payload.key.trim() : "";
  if (!key) return { ok: false, error: "Key is missing." };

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
        [header]: key,
      },
      body: JSON.stringify({ threadId, prompt }),
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) {
      return { ok: false, status: response.status, error: `Grok Bot returned ${response.status}.` };
    }
    return { ok: true, status: response.status };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, error: "Grok Bot did not respond in time." };
    }
    return { ok: false, error: "Could not reach Grok Bot. Check the POST to URL." };
  } finally {
    clearTimeout(timer);
  }
}
