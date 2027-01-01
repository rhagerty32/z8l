/**
 * AI credentials never leave this machine in logs, crash reports, or
 * parser-flag payloads. Strip keys, env dumps, and Authorization headers.
 */

const OPENAI_KEY = /\bsk-[A-Za-z0-9_-]{8,}\b/g;
const ANTHROPIC_KEY = /\bsk-ant-[A-Za-z0-9_-]{8,}\b/g;
const GEMINI_KEY = /\bAIza[A-Za-z0-9_-]{8,}\b/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const ENV_ASSIGN =
  /\b(OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY)\s*=\s*\S+/gi;
const JSON_KEY =
  /"(api[_-]?key|apiKey|authorization|token|secret|access_token|refresh_token|id_token)"\s*:\s*"[^"]*"/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;

export function redactAiText(input: string): string {
  return input
    .replace(ANTHROPIC_KEY, "sk-ant-[redacted]")
    .replace(OPENAI_KEY, "sk-[redacted]")
    .replace(GEMINI_KEY, "AIza[redacted]")
    .replace(BEARER, (_m, scheme: string) => `${scheme} [redacted]`)
    .replace(ENV_ASSIGN, (match) => `${match.split("=")[0]}=[redacted]`)
    .replace(JSON_KEY, '"$1":"[redacted]"')
    .replace(JWT, "[redacted-jwt]");
}

export function redactUnknown(value: unknown): unknown {
  if (typeof value === "string") return redactAiText(value);
  if (Array.isArray(value)) return value.map(redactUnknown);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = /key|secret|token|authorization/i.test(key) ? "[redacted]" : redactUnknown(item);
    }
    return out;
  }
  return value;
}
