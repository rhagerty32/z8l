import { jsonFetch, timeoutForMode, type AiFetch } from "./http.js";
import { AiProviderError, type AiCompleteMode } from "./types.js";

function systemFor(mode: AiCompleteMode): string {
  if (mode === "summary") {
    return "Summarize the email thread. Reply with JSON only: {\"summary\": string}. Keep it short.";
  }
  if (mode === "suggest") {
    return "Draft a brief reply to this email. Reply with JSON only: {\"kind\": string, \"body\": string, \"signOff\": string}. Keep the body to one or two short sentences.";
  }
  return "Draft a reply to this email. Reply with JSON only: {\"kind\": string, \"body\": string, \"signOff\": string}. kind is followup, thanks, or decline. body is the reply without a greeting or sign-off. signOff is the closing line.";
}

export async function completeGemini(input: {
  key: string;
  model: string;
  prompt: string;
  mode: AiCompleteMode;
  fetchImpl: AiFetch;
}): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:generateContent`;
  const payload = await jsonFetch<{
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  }>(
    input.fetchImpl,
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": input.key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemFor(input.mode) }] },
        contents: [{ role: "user", parts: [{ text: input.prompt }] }],
        generationConfig: {
          temperature: input.mode === "suggest" ? 0.2 : 0.4,
          maxOutputTokens: input.mode === "suggest" ? 180 : 800,
          responseMimeType: "application/json",
        },
      }),
    },
    timeoutForMode(input.mode),
    "Gemini complete",
  );
  const text =
    payload.candidates?.[0]?.content?.parts
      ?.map((part) => part.text ?? "")
      .join("")
      .trim() ?? "";
  if (!text) {
    throw new AiProviderError("unknown", "The provider returned an empty reply.", "Try again in a moment.");
  }
  return text;
}

export async function testGeminiKey(key: string, model: string, fetchImpl: AiFetch): Promise<void> {
  await completeGemini({
    key,
    model,
    prompt: 'Reply with {"kind":"thanks","body":"ok","signOff":""}',
    mode: "suggest",
    fetchImpl,
  });
}
