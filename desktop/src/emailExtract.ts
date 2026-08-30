import type { Message } from "./types";
import { marketingHitCount } from "./emailLayout";

export type ExtractKind = "otp" | "amount" | "date" | "tracking" | "yesno";

export type ExtractedChip = {
  kind: ExtractKind;
  label: string;
  value: string;
};

const MAX_CHIPS = 4;

const OTP_CUED =
  /(?:verification|security|login|one[-\s]?time|authentication|auth)?\s*(?:code|otp|pass\s?code|pin)\s*(?:is|:)?\s*([A-Z0-9]{4,8})\b/gi;
const YOUR_CODE = /your\s+(?:verification\s+)?code\s+is\s*[:\s]*([A-Z0-9]{4,8})\b/gi;
const OTP_NEAR = /\b(?:code|otp|passcode|pin)\b/i;

const MONEY =
  /(?:USD|EUR|GBP|CAD|AUD)\s*\$?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|(\d+)(?:\.\d{1,2})?)|\$\s*(\d{1,3}(?:,\d{3})*(?:\.\d{2})?|\d+(?:\.\d{2})?)|(?:€|£)\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)|(\d{1,3}(?:,\d{3})*(?:\.\d{2}))\s*(?:USD|EUR|GBP|CAD|AUD)\b/gi;

const UPS = /\b(1Z[A-Z0-9]{16})\b/gi;
const USPS_22 = /\b(9[0-9]{19,21})\b/g;
const USPS_INTL = /\b([A-Z]{2}\d{9}US)\b/gi;
const TRACK_CUED =
  /(?:tracking(?:\s+(?:number|#|no\.?|code))?|shipment|shipped|package)\s*(?:number|#|is|:)?\s*([A-Z0-9]{10,22})\b/gi;
const TRACK_HINT = /\b(tracking|shipment|shipped|package|ups|fedex|usps|dhl|out for delivery)\b/i;

const DATE_RANGE =
  /\b((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:\s*[–—-]\s*\d{1,2}(?:st|nd|rd|th)?)?(?:,?\s+\d{4})?)\b/gi;
const WEEKDAY_TIME =
  /\b((?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\s+(?:at|by)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/gi;
const NUMERIC_DATE = /\b(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/g;
const ISO_DATE = /\b(\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?)\b/g;
const TIME_ONLY = /\b((?:due|deadline|by|until|expires?(?:\s+at)?|at)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm))\b/gi;
const DATE_CUE = /\b(due|deadline|by|until|expires?|scheduled|appointment|meeting|on|confirm by|rsvp)\b/i;

const ASK_YESNO =
  /\bplease\s+(?:confirm|decline|reply\s+(?:with\s+)?yes(?:\s+or\s+no)?|rsvp)\b|\b(?:accept or decline|reply\s+yes\s+or\s+no|rsvp)\b/i;
const ANSWER_YES = /^(?:yes|yep|yeah|confirmed?|i(?:'ll| will) be there|count me in)\b/i;
const ANSWER_NO = /^(?:no|nope|declined?|can'?t make it|i can(?:not|'t) make it)\b/i;

const ATTACH_FALSE =
  /\b(?:attached|attachment)s?\s+(?:thread|conversation|email|message|above|below|earlier|previous|prior|last)\b|\bin\s+the\s+(?:previous|prior|last|earlier)\s+(?:email|message|thread).{0,48}\battach|\battach(?:ed|ment).{0,32}\b(?:previous|prior|last|earlier)\s+(?:email|message|thread)\b/i;
const ATTACH_TRUE =
  /\b(?:i(?:'ve| have)?\s+attach(?:ed)?|please\s+find\s+(?:the\s+)?attach|see\s+attach(?:ed|ment)|find\s+attach(?:ed|ment)|attach(?:ed|ment)\s+(?:is|are|here|for|to this)|attaching|enclosed|enclos(?:ed|ing)|i(?:'m| am)\s+attach)\b|\b(?:the|an?)\s+attach(?:ed|ment)s?\b/i;

export function htmlToPlainText(html: string): string {
  const source = html.trim();
  if (!source) return "";
  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(source, "text/html");
      return (doc.body?.textContent ?? "").replace(/\s+/g, " ").trim();
    } catch {
      /* fall through */
    }
  }
  return source.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

export function messageExtractText(message: Message): string {
  const visible = (message.body ?? "").trim();
  const html = message.htmlBody?.trim() || "";
  const fromHtml = html ? htmlToPlainText(html) : "";
  if (visible && fromHtml && fromHtml.length > visible.length * 1.2) {
    return `${visible}\n${fromHtml}`;
  }
  return visible || fromHtml;
}

function isYearLike(value: string): boolean {
  return /^(?:19|20)\d{2}$/.test(value);
}

function normalizeChipValue(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function overlaps(start: number, end: number, taken: Array<{ start: number; end: number }>): boolean {
  return taken.some((span) => start < span.end && end > span.start);
}

function collect(
  re: RegExp,
  text: string,
  taken: Array<{ start: number; end: number }>,
  pick: (match: RegExpExecArray) => string | null,
): string[] {
  const out: string[] = [];
  const global = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  let match: RegExpExecArray | null;
  while ((match = global.exec(text))) {
    const raw = pick(match);
    if (!raw) continue;
    const value = normalizeChipValue(raw);
    if (!value || isYearLike(value)) continue;
    const start = match.index;
    const end = start + match[0].length;
    if (overlaps(start, end, taken)) continue;
    taken.push({ start, end });
    out.push(value);
  }
  return out;
}

export function extractFromText(
  text: string,
  hints?: { subject?: string; from?: string },
): ExtractedChip[] {
  const hay = `${hints?.subject ?? ""}\n${text}`.replace(/\s+/g, " ").trim();
  if (!hay) return [];

  const noisy = marketingHitCount(`${hints?.subject ?? ""}\n${text}`) >= 2;
  const taken: Array<{ start: number; end: number }> = [];
  const chips: ExtractedChip[] = [];
  const seen = new Set<string>();

  const push = (chip: ExtractedChip) => {
    const key = `${chip.kind}:${chip.value.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    chips.push(chip);
  };

  const otpHits = [
    ...collect(YOUR_CODE, hay, taken, (m) => m[1] ?? null),
    ...collect(OTP_CUED, hay, taken, (m) => m[1] ?? null),
  ].filter((value) => !isYearLike(value) && !/^\d{1,3}$/.test(value));
  for (const value of otpHits) {
    if (!OTP_NEAR.test(hay) && !/^[A-Z0-9]*\d+[A-Z0-9]*$/i.test(value)) continue;
    if (/^\d{4}$/.test(value) && !OTP_NEAR.test(hay)) continue;
    push({ kind: "otp", label: "Code", value });
  }

  const tracking: string[] = [];
  tracking.push(...collect(UPS, hay, taken, (m) => m[1] ?? null));
  tracking.push(...collect(USPS_INTL, hay, taken, (m) => m[1] ?? null));
  if (TRACK_HINT.test(hay)) {
    tracking.push(...collect(USPS_22, hay, taken, (m) => m[1] ?? null));
    tracking.push(
      ...collect(TRACK_CUED, hay, taken, (m) => {
        const value = m[1] ?? "";
        if (/^\d{10}$/.test(value) && !/\b(dhl|tracking|shipment)\b/i.test(hay)) return null;
        return value;
      }),
    );
  }
  for (const value of tracking) {
    push({ kind: "tracking", label: "Tracking", value });
  }

  const trimmedBody = text.replace(/\s+/g, " ").trim();
  if (trimmedBody.length > 0 && trimmedBody.length < 80) {
    if (ANSWER_YES.test(trimmedBody)) push({ kind: "yesno", label: "Reply", value: "Yes" });
    else if (ANSWER_NO.test(trimmedBody)) push({ kind: "yesno", label: "Reply", value: "No" });
  }
  if (ASK_YESNO.test(hay) && !chips.some((chip) => chip.kind === "yesno")) {
    if (/\bdecline|accept or decline\b/i.test(hay)) push({ kind: "yesno", label: "RSVP", value: "Confirm / decline" });
    else if (/\byes\s+or\s+no\b/i.test(hay)) push({ kind: "yesno", label: "Reply", value: "Yes / no" });
    else push({ kind: "yesno", label: "Action", value: "Confirm" });
  }

  if (!noisy) {
    const amounts = collect(MONEY, hay, taken, (m) => {
      const raw = m[0];
      if (!/[\$€£]|USD|EUR|GBP|CAD|AUD/i.test(raw)) return null;
      return raw;
    });
    if (amounts.length <= 3) {
      for (const value of amounts.slice(0, 2)) {
        push({ kind: "amount", label: "Amount", value });
      }
    }

    const dateCue = DATE_CUE.test(hay) || DATE_CUE.test(hints?.subject ?? "");
    const dates = [
      ...collect(DATE_RANGE, hay, taken, (m) => m[1] ?? null),
      ...collect(WEEKDAY_TIME, hay, taken, (m) => {
        const value = m[1] ?? "";
        if (!/\d/.test(value) && !dateCue) return null;
        return value;
      }),
      ...collect(TIME_ONLY, hay, taken, (m) => m[1] ?? null),
      ...collect(ISO_DATE, hay, taken, (m) => m[1] ?? null),
      ...collect(NUMERIC_DATE, hay, taken, (m) => {
        const value = m[1] ?? "";
        if (!dateCue && !/\d{4}/.test(value)) return null;
        return value;
      }),
    ];
    if (dates.length <= 4) {
      for (const value of dates.slice(0, 2)) {
        push({ kind: "date", label: "When", value });
      }
    }
  }

  const order: ExtractKind[] = ["otp", "tracking", "yesno", "amount", "date"];
  return chips
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
    .slice(0, MAX_CHIPS);
}

export function extractFromMessage(message: Message, subject?: string): ExtractedChip[] {
  if (message.isPartial) return [];
  return extractFromText(messageExtractText(message), { subject, from: message.from });
}

export function shouldWarnForgottenAttachment(plain: string): boolean {
  const text = plain.replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (ATTACH_FALSE.test(text)) return false;
  return ATTACH_TRUE.test(text);
}

/** Paper-trail signal: this message is mostly a code, receipt, or shipment. */
export function looksLikeFilingSlip(text: string, subject?: string): boolean {
  const chips = extractFromText(text, { subject });
  return chips.some((chip) => chip.kind === "otp" || chip.kind === "tracking");
}

