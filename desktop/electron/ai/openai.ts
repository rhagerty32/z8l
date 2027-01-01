import { jsonFetch, timeoutForMode, type AiFetch } from "./http.js";
import { AiProviderError, type AiCompleteMode, type DraftReplyResult } from "./types.js";

const DEFAULT_BASE = "https://api.openai.com/v1";

function headers(key: string): Record<string, string> {
  return {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
  };
}

export function openaiBaseUrl(custom?: string): string {
  const raw = custom?.trim().replace(/\/+$/, "") || DEFAULT_BASE;
  if (!/^https?:\/\//i.test(raw)) {
    throw new AiProviderError(
      "unknown",
      "That base URL isn’t valid.",
      "Use an https URL that ends with /v1, like https://api.openai.com/v1.",
    );
  }
  return raw;
}

export async function testOpenAiKey(
  key: string,
  model: string,
  fetchImpl: AiFetch,
  baseUrl?: string,
): Promise<void> {
  const base = openaiBaseUrl(baseUrl);
  const listed = await jsonFetch<{ data?: { id?: string }[] }>(
    fetchImpl,
    `${base}/models`,
    { method: "GET", headers: headers(key) },
    timeoutForMode("test"),
    "OpenAI models",
  );
  const ids = (listed.data ?? []).map((row) => row.id).filter(Boolean) as string[];
  if (ids.length && model && !ids.includes(model)) {
    throw new AiProviderError(
      "model_unavailable",
      "That model isn’t available on this account.",
      "Pick another model, or check that this key’s plan includes it.",
    );
  }
}

function systemFor(mode: AiCompleteMode): string {
  if (mode === "summary") {
    return "Summarize the email thread. Reply with JSON only: {\"summary\": string}. Keep it short.";
  }
  if (mode === "suggest") {
    return "Draft a brief reply to this email. Reply with JSON only: {\"kind\": string, \"body\": string, \"signOff\": string}. Keep the body to one or two short sentences.";
  }
  return "Draft a reply to this email. Reply with JSON only: {\"kind\": string, \"body\": string, \"signOff\": string}. kind is followup, thanks, or decline. body is the reply without a greeting or sign-off. signOff is the closing line.";
}

export async function completeOpenAi(input: {
  key: string;
  model: string;
  prompt: string;
  mode: AiCompleteMode;
  fetchImpl: AiFetch;
  baseUrl?: string;
}): Promise<string> {
  const base = openaiBaseUrl(input.baseUrl);
  const payload = await jsonFetch<{
    choices?: { message?: { content?: string } }[];
  }>(
    input.fetchImpl,
    `${base}/chat/completions`,
    {
      method: "POST",
      headers: headers(input.key),
      body: JSON.stringify({
        model: input.model,
        temperature: input.mode === "suggest" ? 0.2 : 0.4,
        max_tokens: input.mode === "suggest" ? 180 : 800,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemFor(input.mode) },
          { role: "user", content: input.prompt },
        ],
      }),
    },
    timeoutForMode(input.mode),
    "OpenAI complete",
  );
  const content = payload.choices?.[0]?.message?.content?.trim() ?? "";
  if (!content) {
    throw new AiProviderError("unknown", "The provider returned an empty reply.", "Try again in a moment.");
  }
  return content;
}

export function parseDraftJson(raw: string): DraftReplyResult {
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { kind: "followup", body: raw.trim(), signOff: "" };
  }
  const body = typeof parsed.body === "string" ? parsed.body : typeof parsed.summary === "string" ? parsed.summary : raw.trim();
  return {
    kind: typeof parsed.kind === "string" ? parsed.kind : "followup",
    body,
    signOff: typeof parsed.signOff === "string" ? parsed.signOff : "",
  };
}
