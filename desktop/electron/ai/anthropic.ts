import { jsonFetch, timeoutForMode, type AiFetch } from "./http.js";
import { AiProviderError, type AiCompleteMode } from "./types.js";

const ANTHROPIC_VERSION = "2023-06-01";

function systemFor(mode: AiCompleteMode): string {
  if (mode === "summary") {
    return "Summarize the email thread. Reply with JSON only: {\"summary\": string}. Keep it short.";
  }
  if (mode === "suggest") {
    return "Draft a brief reply to this email. Reply with JSON only: {\"kind\": string, \"body\": string, \"signOff\": string}. Keep the body to one or two short sentences.";
  }
  return "Draft a reply to this email. Reply with JSON only: {\"kind\": string, \"body\": string, \"signOff\": string}. kind is followup, thanks, or decline. body is the reply without a greeting or sign-off. signOff is the closing line.";
}

export async function completeAnthropic(input: {
  key: string;
  model: string;
  prompt: string;
  mode: AiCompleteMode;
  fetchImpl: AiFetch;
}): Promise<string> {
  const payload = await jsonFetch<{
    content?: { type?: string; text?: string }[];
  }>(
    input.fetchImpl,
    "https://api.anthropic.com/v1/messages",
    {
      method: "POST",
      headers: {
        "x-api-key": input.key,
        "anthropic-version": ANTHROPIC_VERSION,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: input.model,
        max_tokens: input.mode === "suggest" ? 180 : 800,
        temperature: input.mode === "suggest" ? 0.2 : 0.4,
        system: systemFor(input.mode),
        messages: [{ role: "user", content: input.prompt }],
      }),
    },
    timeoutForMode(input.mode),
    "Anthropic complete",
  );
  const text = (payload.content ?? [])
    .map((block) => (block.type === "text" ? block.text ?? "" : ""))
    .join("")
    .trim();
  if (!text) {
    throw new AiProviderError("unknown", "The provider returned an empty reply.", "Try again in a moment.");
  }
  return text;
}

export async function testAnthropicKey(key: string, model: string, fetchImpl: AiFetch): Promise<void> {
  await completeAnthropic({
    key,
    model,
    prompt: 'Reply with {"kind":"thanks","body":"ok","signOff":""}',
    mode: "suggest",
    fetchImpl,
  });
}
