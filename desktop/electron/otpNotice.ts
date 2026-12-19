/**
 * A sign-in code in a mail preview. The banner and the Apple push both use this.
 * Keep supabase/functions/_shared/otpNotice.ts in step with this file.
 */

const KEYWORD =
  /(?<![\p{L}])(?:otp|2fa|one[-\s]?time(?:\s+(?:password|code|passcode))?|verification(?:\s+code)?|security\s+code|login\s+code|sign[-\s]?in\s+code|auth(?:entication)?\s+code|(?<!zip\s)(?<!area\s)(?<!bar)(?<!error\s)(?<!status\s)(?<!country\s)(?<!discount\s)(?<!promo\s)(?<!coupon\s)(?<!short\s)(?<!reason\s)(?<!network\s)code)(?![\p{L}])/iu;

/** A whole number, including "482 193". A longer run (a phone, a meeting id) is not a slice of it. */
const DIGIT_RUN = /(?<!\d)(\d+(?:[ \t-]\d+)*)(?!\d)/g;
const MIXED = /\b([A-Za-z0-9]{5,8})\b/g;

/** True for a code this module would copy. */
export function isOtpCode(value: string): boolean {
  if (/^\d{4,8}$/.test(value)) return !year(value);
  return /^[A-Z0-9]{5,8}$/.test(value) && /\d/.test(value) && /[A-Z]/.test(value);
}

export function otpCopiedBody(code: string): string {
  return `${code} has been copied!`;
}

/** The first sign-in code in the subject or preview, or null. */
export function otpCodeInNotice(...parts: Array<string | undefined>): string | null {
  const text = parts
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .join("\n")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  const found = { index: -1, code: "" };
  const consider = (index: number, raw: string) => {
    const code = normalize(raw);
    if (!code || !keywordNear(text, index, raw.length)) return;
    if (found.code === "" || index < found.index) {
      found.index = index;
      found.code = code;
    }
  };
  for (const match of text.matchAll(DIGIT_RUN)) {
    const raw = match[1] ?? "";
    const digits = raw.replace(/[\s-]/g, "");
    if (digits.length < 4 || digits.length > 8) continue;
    consider(match.index ?? 0, raw);
  }
  for (const match of text.matchAll(MIXED)) {
    const token = match[1] ?? "";
    if (!/\d/.test(token) || !/[A-Za-z]/.test(token)) continue;
    consider(match.index ?? 0, token);
  }
  return found.code || null;
}

/** The sign-in code in a thread, from the newest incoming message. The preview is the fallback. */
export function otpCodeForThread(
  subject: string | undefined,
  messages: Array<{ body?: string; fromSelf?: boolean; isDraft?: boolean }> | undefined,
  preview?: string,
): string | null {
  if (messages && messages.length > 0) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (!message || message.fromSelf || message.isDraft) continue;
      const code = otpCodeInNotice(subject, message.body);
      if (code) return code;
    }
    return null;
  }
  return otpCodeInNotice(subject, preview);
}

function year(digits: string): boolean {
  if (digits.length !== 4) return false;
  const value = Number(digits);
  return value >= 1990 && value <= 2035;
}

function normalize(raw: string): string | null {
  if (/[A-Za-z]/.test(raw)) {
    const code = raw.toUpperCase();
    return isOtpCode(code) ? code : null;
  }
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^\d{4,8}$/.test(digits) || year(digits)) return null;
  return digits;
}

function keywordNear(text: string, index: number, length: number): boolean {
  const from = Math.max(0, index - 48);
  const to = Math.min(text.length, index + length + 48);
  return KEYWORD.test(text.slice(from, to));
}
