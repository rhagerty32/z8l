import type { AiKeyHint, AiKeyKind } from "./types.js";

export function validatePastedKey(kind: AiKeyKind, value: string): AiKeyHint {
  const key = value.trim();
  if (!key) return { ok: false, message: "Paste a key to continue." };
  if (/\s/.test(key)) return { ok: false, message: "Keys shouldn’t have spaces. Paste it again." };
  switch (kind) {
    case "openai":
    case "openai-compat":
      if (!key.startsWith("sk-") || key.length < 20) {
        return { ok: false, message: "OpenAI keys start with sk- and are longer than this." };
      }
      return { ok: true, message: "Looks like a key. Testing the connection…" };
    case "anthropic":
      if (!key.startsWith("sk-ant-") || key.length < 24) {
        return { ok: false, message: "Anthropic keys start with sk-ant-." };
      }
      return { ok: true, message: "Looks like a key. Testing the connection…" };
    case "gemini":
      if (key.length < 20) return { ok: false, message: "That doesn’t look long enough to be a Gemini key." };
      return { ok: true, message: "Looks like a key. Testing the connection…" };
  }
}

export function validateBaseUrl(value: string): AiKeyHint {
  const raw = value.trim();
  if (!raw) return { ok: false, message: "Paste the API base URL, like https://api.openai.com/v1." };
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return { ok: false, message: "Use an http or https URL." };
    }
    return { ok: true, message: "" };
  } catch {
    return { ok: false, message: "That URL isn’t valid." };
  }
}
