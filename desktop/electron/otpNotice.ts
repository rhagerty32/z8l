/**
 * A sign-in code in a mail preview. The banner and the Apple push both use this.
 * Keep supabase/functions/_shared/otpNotice.ts in step with this file.
 */

/**
 * Sign-in context only. Bare "code" is deliberately absent: door, gate,
 * access, confirmation, pickup, and locker codes are not sign-in codes, and
 * matching them auto-archived real mail. A number near one of these phrases
 * is a credential; a number near the word "code" alone is not.
 */
const KEYWORD =
  /(?<![\p{L}])(?:otp|2fa|mfa|two[-\s]factor|multi[-\s]factor|one[-\s]?time(?:\s+(?:password|code|passcode|pin))?|verification(?:\s+(?:code|number|pin|otp))|security\s+code|login\s+code|sign[-\s]?in\s+code|auth(?:entication)?\s+code|apple\s+id\s+code|temporary\s+(?:password|code|pin)|code\s+to\s+(?:sign\s+in|log\s+in|verify|confirm)|(?:sign\s+in|log\s+in|verify|confirm)\s+(?:with|using)\s+(?:this\s+)?code|enter\s+(?:this\s+)?(?:verification\s+)?code|confirm\s+your\s+(?:identity|account|email)|verify\s+your\s+(?:identity|account|email|sign[-\s]?in|login))(?![\p{L}])/iu;

/** A whole number, including "482 193". Digits inside a longer hex token are not a slice of it. */
const DIGIT_RUN = /(?<![A-Za-z0-9])(\d+(?:[ \t-]\d+)*)(?![A-Za-z0-9])/g;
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

/**
 * The sign-in code in a thread, from its newest message only. The preview is
 * the fallback when no messages are loaded. An older code must not win once
 * the thread has moved on: a human reply (or the user's own reply) after a
 * code means the thread is ordinary mail again, and copying or auto-archiving
 * it on the strength of the old code is wrong. Drafts do not count as the
 * newest message; they have not been sent.
 */
export function otpCodeForThread(
  subject: string | undefined,
  messages: Array<{ body?: string; fromSelf?: boolean; isDraft?: boolean }> | undefined,
  preview?: string,
): string | null {
  if (messages && messages.length > 0) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (!message || message.isDraft) continue;
      if (message.fromSelf) return null;
      return otpCodeInNotice(subject, message.body);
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
    // Mixed codes arrive uppercase (AB12CD). A mixed-case token is a meeting
    // passcode or a word with digits, not a sign-in code.
    if (/[a-z]/.test(raw)) return null;
    return isOtpCode(raw) ? raw : null;
  }
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^\d{4,8}$/.test(digits) || year(digits) || dateLike(raw, digits)) return null;
  return digits;
}

/** ISO dates and compact YYYYMMDD next to "verification" are not sign-in codes. */
function dateLike(raw: string, digits: string): boolean {
  if (/^\d{4}[./-]\d{1,2}([./-]\d{1,2})?$/.test(raw.trim())) return true;
  if (digits.length !== 8 || !/^20\d{6}$/.test(digits)) return false;
  const month = Number(digits.slice(4, 6));
  const day = Number(digits.slice(6, 8));
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

function keywordNear(text: string, index: number, length: number): boolean {
  const from = Math.max(0, index - 48);
  const to = Math.min(text.length, index + length + 48);
  return KEYWORD.test(text.slice(from, to));
}
