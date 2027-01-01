import { fetchAndConsumeWithTimeout } from "../fetchTimeout.js";
import { mapProviderHttpError, timeoutForMode, type AiFetch } from "./http.js";
import { AiProviderError, DEFAULT_MODELS, type AiCompleteMode } from "./types.js";

const RESOURCE = "https://api.openai.com/v1";

export type ChatGptModel = { slug: string; display_name: string; visibility?: string };

function instructionsFor(mode: AiCompleteMode): string {
  if (mode === "summary") {
    return "Summarize the email thread. Reply with JSON only: {\"summary\": string}. Keep it short.";
  }
  if (mode === "suggest") {
    return "Draft a brief reply to this email. Reply with JSON only: {\"kind\": string, \"body\": string, \"signOff\": string}. Keep the body to one or two short sentences.";
  }
  return "Draft a reply to this email. Reply with JSON only: {\"kind\": string, \"body\": string, \"signOff\": string}. kind is followup, thanks, or decline. body is the reply without a greeting or sign-off. signOff is the closing line.";
}

export function mapChatGptError(status: number, body: string, streamCode?: string): AiProviderError {
  const code = streamCode || "";
  const text = `${code} ${body}`;
  if (code === "subscription_sharing_user_not_eligible" || /subscription_sharing_user_not_eligible/.test(text)) {
    return new AiProviderError(
      "not_eligible",
      "This ChatGPT account can’t use the plan in z8l.",
      "Use Codex or paste an API key instead.",
    );
  }
  if (code === "subscription_sharing_usage_limit_exceeded" || /subscription_sharing_usage_limit_exceeded/.test(text)) {
    return new AiProviderError(
      "usage_limit",
      "Usage limit reached.",
      "Review this app’s limit in ChatGPT settings, or use Codex or an API key.",
    );
  }
  if (code === "subscription_sharing_unsupported_capability" || /subscription_sharing_unsupported_capability/.test(text)) {
    return new AiProviderError(
      "model_unavailable",
      "That model isn’t available on this ChatGPT plan.",
      "Pick another model, or use Codex or an API key.",
    );
  }
  if (code === "subscription_sharing_usage_unavailable" || code === "subscription_sharing_user_unavailable") {
    return new AiProviderError("network", "ChatGPT plan usage isn’t available right now.", "Try again in a moment.");
  }
  if (status === 401 || code === "subscription_sharing_invalid_user") {
    return new AiProviderError("session_expired", "Your ChatGPT connection expired.", "Sign in with ChatGPT again.");
  }
  if (status === 403) {
    return new AiProviderError(
      "not_eligible",
      "This ChatGPT account can’t use the plan in z8l.",
      "Use Codex or paste an API key instead.",
    );
  }
  return mapProviderHttpError(status, body);
}

export function pickDefaultModels(models: ChatGptModel[]): { model: string; autocompleteModel: string } {
  const listed = models
    .filter((row) => !row.visibility || row.visibility === "list")
    .map((row) => row.slug.trim())
    .filter(Boolean);
  if (!listed.length) return DEFAULT_MODELS.chatgpt;
  const fast = listed.find((slug) => /mini|nano|flash|instant|lite|fast/i.test(slug));
  const main = listed.find((slug) => slug !== fast) ?? listed[0];
  return { model: main, autocompleteModel: fast ?? main };
}

export async function listChatGptModels(accessToken: string, fetchImpl: AiFetch): Promise<ChatGptModel[]> {
  const payload = await fetchAndConsumeWithTimeout(
    fetchImpl,
    `${RESOURCE}/models`,
    { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } },
    timeoutForMode("test"),
    "ChatGPT models",
    async (response) => {
      const text = await response.text();
      if (!response.ok) throw mapChatGptError(response.status, text);
      return text;
    },
  );
  let parsed: { models?: ChatGptModel[]; data?: { id?: string }[] };
  try {
    parsed = JSON.parse(payload) as { models?: ChatGptModel[]; data?: { id?: string }[] };
  } catch {
    throw new AiProviderError("unknown", "The provider sent a response we couldn’t read.", "Try again in a moment.");
  }
  if (Array.isArray(parsed.models)) {
    return parsed.models.filter((row) => row && typeof row.slug === "string");
  }
  return (parsed.data ?? [])
    .map((row) => row.id)
    .filter((id): id is string => Boolean(id))
    .map((slug) => ({ slug, display_name: slug, visibility: "list" }));
}

async function readSseText(response: Response): Promise<string> {
  if (!response.body) return response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let raw = "";
  let text = "";
  let completed = false;
  let failed: AiProviderError | null = null;
  const consume = (chunk: string) => {
    raw += chunk;
    const parts = raw.split(/\r?\n\r?\n/);
    raw = parts.pop() ?? "";
    for (const part of parts) {
      const dataLines = part
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .filter((line) => line && line !== "[DONE]");
      for (const data of dataLines) {
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(data) as Record<string, unknown>;
        } catch {
          continue;
        }
        const type = typeof event.type === "string" ? event.type : "";
        if (type === "response.output_text.delta" && typeof event.delta === "string") {
          text += event.delta;
        } else if (type === "response.completed") {
          completed = true;
        } else if (type === "response.failed" || type === "response.incomplete" || type === "error") {
          const responseObj = event.response as { error?: { code?: string; message?: string } } | undefined;
          const code = responseObj?.error?.code ?? (typeof event.code === "string" ? event.code : "");
          failed = mapChatGptError(0, JSON.stringify(event), code);
        }
      }
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    consume(decoder.decode(value, { stream: true }));
  }
  consume(decoder.decode());
  if (raw.trim()) consume("\n\n");
  if (failed) throw failed;
  if (!completed && !text.trim()) {
    throw new AiProviderError("unknown", "The provider returned an empty reply.", "Try again in a moment.");
  }
  return text.trim();
}

export async function completeChatGpt(input: {
  accessToken: string;
  model: string;
  prompt: string;
  mode: AiCompleteMode;
  fetchImpl: AiFetch;
}): Promise<string> {
  const body = JSON.stringify({
    model: input.model,
    instructions: instructionsFor(input.mode),
    input: [{ role: "user", content: input.prompt }],
    store: false,
    stream: true,
  });
  return fetchAndConsumeWithTimeout(
    input.fetchImpl,
    `${RESOURCE}/responses`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "Content-Type": "application/json",
      },
      body,
    },
    timeoutForMode(input.mode),
    "ChatGPT complete",
    async (response) => {
      if (!response.ok) {
        const text = await response.text();
        let code = "";
        try {
          const parsed = JSON.parse(text) as { error?: { code?: string }; detail?: string };
          code = parsed.error?.code ?? "";
        } catch {
          /* admission errors may be {detail} */
        }
        throw mapChatGptError(response.status, text, code);
      }
      const text = await readSseText(response);
      if (!text) {
        throw new AiProviderError("unknown", "The provider returned an empty reply.", "Try again in a moment.");
      }
      return text;
    },
  );
}
