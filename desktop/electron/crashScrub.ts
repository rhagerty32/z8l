import { createHash } from "node:crypto";
import { redactAiText } from "./ai/redact.js";

/**
 * Scrubbing for opt-in crash reports. A stack trace or log tail can carry
 * email addresses, Gmail thread/message ids, OAuth tokens and the user's
 * home-directory name. None of that may leave the machine, so every string
 * in a report passes through here first. Function names, file basenames and
 * line numbers survive — that is the part that makes a report useful.
 */

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const GOOGLE_TOKEN = /\bya29\.[A-Za-z0-9._-]+/g;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const SECRET_KV =
  /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|password|passwd|secret|authorization|token)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi;
const URL_QUERY = /(https?:\/\/[^\s"'<>?]+)\?[^\s"'<>]*/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
/** Gmail thread/message ids are 16+ hex chars; so are most opaque ids in logs. */
const LONG_HEX = /\b[0-9a-f]{16,}\b/gi;
/** Base64/base64url-ish opaque tokens. Digit+letter required so long identifiers survive. */
const OPAQUE_TOKEN = /\b[A-Za-z0-9_-]{20,}\b/g;

export type ScrubOptions = {
  /** Exact home directory to collapse to `~` (e.g. /Users/ryan). */
  homeDir?: string | null;
};

export function scrubText(input: string, options: ScrubOptions = {}): string {
  let out = redactAiText(input);
  const home = options.homeDir?.trim();
  if (home) out = out.split(home).join("~");
  // Any user's home, not just this one (shared logs, other machines' paths in errors).
  out = out.replace(/\/(?:Users|home)\/[^/\s:'"]+/g, "~");
  out = out.replace(/[A-Za-z]:\\Users\\[^\\\s:'"]+/g, "~");
  out = out.replace(EMAIL, "[email]");
  out = out.replace(BEARER, (_m, scheme: string) => `${scheme} [redacted]`);
  out = out.replace(GOOGLE_TOKEN, "[redacted]");
  out = out.replace(JWT, "[redacted]");
  out = out.replace(SECRET_KV, (match, key: string, sep: string, value: string) =>
    /^(bearer|basic|\[redacted\])$/i.test(value) ? match : `${key}${sep}[redacted]`,
  );
  out = out.replace(URL_QUERY, "$1?[redacted]");
  out = out.replace(UUID, "[id]");
  out = out.replace(LONG_HEX, "[id]");
  out = out.replace(OPAQUE_TOKEN, (token) =>
    /[0-9]/.test(token) && /[A-Za-z]/.test(token) ? "[id]" : token,
  );
  out = out.replace(/z8l-sync:\/\/[^\s"'<>]+/gi, "[redacted]");
  out = out.replace(/\bZ8L1(?:-[0-9A-Z]{4}){13}\b/gi, "[redacted]");
  out = out.replace(/"ciphertext"\s*:\s*"[^"]*"/gi, '"ciphertext":"[redacted]"');
  out = out.replace(/"nonce"\s*:\s*"[^"]*"/gi, '"nonce":"[redacted]"');
  return out;
}

/** Last `maxLines` lines of a log, scrubbed. Input is the raw file tail. */
export function scrubLogTail(raw: string, maxLines = 50, options: ScrubOptions = {}): string {
  const lines = raw.split("\n").filter((line) => line.length > 0);
  return scrubText(lines.slice(-maxLines).join("\n"), options);
}

/**
 * One stack frame reduced to what is stable across builds and machines:
 * function name + file basename, no line/column, no bundler content hash,
 * no directory (which would carry the username anyway).
 */
export function normalizeFrame(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("at ")) return null;
  const body = trimmed.slice(3).trim();
  const paren = body.match(/^(.*?)\s*\((.*)\)$/);
  const fn = (paren ? paren[1] : "").trim() || "<anonymous>";
  const where = paren ? paren[2] : body;
  const file = where
    .replace(/:\d+:\d+$/, "")
    .replace(/[?#].*$/, "")
    .split(/[\\/]/)
    .pop()
    ?.replace(/-[A-Za-z0-9_-]{8,}(\.[a-z]+)$/i, "$1");
  if (!file) return fn;
  return `${fn} (${file})`;
}

export function normalizedFrames(stack: string | null | undefined, max = 5): string[] {
  if (!stack) return [];
  const frames: string[] = [];
  for (const line of stack.split("\n")) {
    const frame = normalizeFrame(line);
    if (frame) frames.push(frame);
    if (frames.length >= max) break;
  }
  return frames;
}

/**
 * Grouping key for "the same crash": error type + top normalized frames.
 * Falls back to the scrubbed, number-stripped message when there is no stack
 * (render-process-gone, non-Error rejections).
 */
export function crashFingerprint(input: {
  errorType: string;
  errorName?: string | null;
  message?: string | null;
  stack?: string | null;
}): string {
  const frames = normalizedFrames(input.stack);
  const basis =
    frames.length > 0
      ? frames.join("\n")
      : scrubText(input.message ?? "")
          .replace(/\d+/g, "#")
          .slice(0, 200);
  return createHash("sha256")
    .update(`${input.errorType}\n${input.errorName ?? ""}\n${basis}`)
    .digest("hex");
}
