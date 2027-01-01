/**
 * Shared shape for read-only CRM email history (HubSpot + GoHighLevel).
 * Fetched on demand from the contact page only; never cached, indexed, or
 * fed to AI summaries.
 */
export type CrmEmailSource = "hubspot" | "gohighlevel";

/** One provider-side email attachment. Bytes are fetched only on open/download. */
export type CrmAttachment = {
  /** Provider file id (HubSpot Files API id). */
  id: string;
  filename: string;
  byteCount: number;
  extension?: string;
  mimeType?: string;
  /** HubSpot file type: IMG, DOCUMENT, AUDIO, MOVIE, or OTHER. */
  fileType?: string;
  width?: number;
  height?: number;
  /** Why metadata/bytes could not be read (missing Files scope, deleted, sensitive). */
  unavailableReason?: string;
};

export type CrmEmail = {
  source: CrmEmailSource;
  /** Provider-side id (HubSpot engagement id / GHL message id). */
  id: string;
  subject: string;
  /** Plain-text body; derived from HTML when the provider has no text part. */
  text: string;
  /** Raw HTML body when the provider returns one; rendered sandboxed. */
  html: string;
  /** "inbound" | "outbound" | "" when the provider does not say. */
  direction: string;
  from: string;
  /** Sender display name when the provider kept one (HubSpot headers). */
  fromName?: string;
  /** RFC Message-ID, when the provider kept it; drives thread grouping/dedupe. */
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  /** Provider thread id (HubSpot hs_email_thread_id): authoritative grouping. */
  threadId?: string;
  /** Provider engagement id this message replies to (hs_in_reply_to_engagement_id). */
  inReplyToEngagementId?: string;
  to: string[];
  cc: string[];
  /** Epoch ms; 0 when unknown. */
  timestamp: number;
  /** True when the provider returned the record with the body withheld/redacted. */
  redacted: boolean;
  attachmentCount: number;
  /** Attachment metadata when the provider exposes it (HubSpot Files API). */
  attachments?: CrmAttachment[];
};

export const CRM_HISTORY_LIMIT = 50;

const MAX_BODY_CHARS = 200_000;

export function capBody(value: string): string {
  return value.length > MAX_BODY_CHARS ? value.slice(0, MAX_BODY_CHARS) : value;
}

/** Crude but safe HTML→text for providers that only return an HTML body. */
export function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parseTimestamp(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    // Providers mix seconds and ms; anything before 2001 in ms is seconds.
    return value > 0 && value < 1_000_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === "string" && value.trim()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return parseTimestamp(numeric);
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

/** Split a provider address field ("a@x, b@y" / "Name <a@x>; c@y") into addresses. */
export function splitAddresses(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => splitAddresses(item));
  if (typeof value !== "string") return [];
  return value
    .split(/[,;]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Newest first, deduped by source+id, capped. */
export function finishCrmHistory(emails: CrmEmail[]): CrmEmail[] {
  const seen = new Set<string>();
  const out: CrmEmail[] = [];
  for (const email of emails) {
    const key = `${email.source}:${email.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  out.sort((a, b) => b.timestamp - a.timestamp);
  return out.slice(0, CRM_HISTORY_LIMIT);
}
