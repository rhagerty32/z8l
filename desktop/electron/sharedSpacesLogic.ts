import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Message } from "./types.js";

/**
 * Collaborative Spaces: what one member's Mac may share, and in what shape. Pure, so it is tested
 * without Electron. Postgres re-checks every rule at commit (z8l_share_commit_as); this side exists so
 * nothing ineligible is ever read, compressed or uploaded in the first place.
 *
 * Precedence: an exclusion beats everything, then the hard refusals (Bcc, drafts and scheduled mail,
 * Trash and Spam, older than 90 days, mail only between my own addresses, internal-only mail for
 * rule-based sharing), then a hand-added message, then the Space's people and domain rules.
 * Sharing is per message. Quoted history is never uploaded (only the message's own text).
 */

export type SharedRules = { domains: string[]; emails: string[]; exclusions: string[] };

export const SHARE_WINDOW_MS = 90 * 24 * 3600 * 1000;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_MESSAGE_BYTES = 100 * 1024 * 1024;
export const MAX_SUBJECT = 300;
export const MAX_SNIPPET = 180;

export type ShareContext = {
  rules: SharedRules;
  /** The Space's organization (the owner's Workspace hd). */
  orgDomain: string;
  /** My address and send-as aliases, lowercase. */
  ownAddresses: string[];
  nowMs: number;
  /** Message keys I hand-added to this Space (exact keys only). */
  manualKeys: ReadonlySet<string>;
  /** Message and thread keys anyone excluded from this Space. */
  excludedKeys: ReadonlySet<string>;
};

export type ThreadFace = { threadId: string; subject: string; mailbox?: string; reason: "rule" | "manual" };

export type Refusal =
  | "excluded"
  | "draft"
  | "trash"
  | "window"
  | "bcc"
  | "own"
  | "internal_only"
  | "no_rule_match"
  | "not_loaded";

const lower = (s: string | undefined | null) => (s ?? "").trim().toLowerCase();
const domainOf = (addr: string) => lower(addr).split("@")[1] ?? "";
const inDomain = (addr: string, domain: string) => {
  const d = domainOf(addr);
  return Boolean(domain) && (d === domain || d.endsWith(`.${domain}`));
};

export function addrExcluded(rules: SharedRules, addr: string): boolean {
  const a = lower(addr);
  const [local, domain = ""] = a.split("@");
  return rules.exclusions.some((x) => {
    const e = lower(x);
    if (e === a) return true;
    if (e.startsWith("@")) return domain === e.slice(1) || domain.endsWith(`.${e.slice(1)}`);
    if (e.endsWith("@")) return `${local}@` === e;
    return false;
  });
}

export function addrIncluded(rules: SharedRules, addr: string): boolean {
  const a = lower(addr);
  return rules.emails.some((e) => lower(e) === a) || rules.domains.some((d) => inDomain(a, lower(d).replace(/^@/, "")));
}

/** SHA-256 hex of the lowercased Message-ID without brackets; without one, of From, Date, Subject and sorted recipients. */
export function msgKeyFor(message: Pick<Message, "rfcMessageID" | "from" | "sentAt" | "recipientEmails">, subject: string): string {
  const id = lower(message.rfcMessageID).replace(/^<|>$/g, "");
  const basis = id || ["nomsgid", lower(message.from), message.sentAt, subject.trim(), [...message.recipientEmails].map(lower).sort().join(",")].join("\n");
  return createHash("sha256").update(basis, "utf8").digest("hex");
}

export function keyOfId(rfcId: string | undefined): string | null {
  const id = lower(rfcId).replace(/^<|>$/g, "");
  return id ? createHash("sha256").update(id, "utf8").digest("hex") : null;
}

/** Why this message must not be shared, or null when it may be. */
export function shareRefusal(message: Message, face: ThreadFace, key: string, ctx: ShareContext): Refusal | null {
  if (ctx.excludedKeys.has(key) || ctx.excludedKeys.has(`thread:${face.threadId}`)) return "excluded";
  const inReply = keyOfId(message.rfcInReplyTo);
  if (inReply && ctx.excludedKeys.has(inReply)) return "excluded";
  if (message.isDraft || message.scheduledAt || message.scheduleId) return "draft";
  if (face.mailbox === "trash" || face.mailbox === "spam") return "trash";
  const sent = Date.parse(message.sentAt);
  if (!Number.isFinite(sent) || sent < ctx.nowMs - SHARE_WINDOW_MS) return "window";
  const own = new Set(ctx.ownAddresses.map(lower));
  const from = lower(message.from);
  const recipients = message.recipientEmails.map(lower).filter(Boolean);
  const mine = own.has(from) || message.fromSelf === true;
  // Received as Bcc: none of my addresses is in From/To/Cc. The Bcc line itself is never uploaded.
  if (!mine && !recipients.some((r) => own.has(r))) return "bcc";
  const participants = [from, ...recipients].filter((a) => a.includes("@"));
  if (participants.every((a) => own.has(a))) return "own";
  // Internal team mail is a hard refusal: a manual add can't share it either (CS3 / CS5b "Stays private").
  if (participants.every((a) => inDomain(a, ctx.orgDomain))) return "internal_only";
  if (face.reason === "manual") return ctx.manualKeys.has(key) ? null : "no_rule_match";
  if (ctx.manualKeys.has(key)) return null;
  if (!participants.some((a) => addrIncluded(ctx.rules, a) && !addrExcluded(ctx.rules, a))) return "no_rule_match";
  return null;
}

/** The message's own words only: quoted history and the raw MIME are left behind. */
export type SharedBody = { v: 1; text: string; html?: string };

export function sharedBodyOf(message: Message): SharedBody {
  const html = (message.htmlBody ?? "").trim();
  return { v: 1, text: message.body ?? "", ...(html ? { html } : {}) };
}

export function snippetOf(message: Message): string {
  return (message.body ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_SNIPPET);
}

export function packBody(body: SharedBody): { bytes: Buffer; sha256: string } {
  // gzip without a timestamp is deterministic, so two members sharing the same message dedupe.
  const bytes = gzipSync(Buffer.from(JSON.stringify(body), "utf8"), { level: 9 });
  return { bytes, sha256: sha256Hex(bytes) };
}

export function unpackBody(bytes: Uint8Array, enc: string): SharedBody | null {
  try {
    const raw = enc === "gzip" ? gunzipSync(bytes) : Buffer.from(bytes);
    const parsed = JSON.parse(raw.toString("utf8")) as SharedBody;
    if (!parsed || parsed.v !== 1 || typeof parsed.text !== "string") return null;
    return { v: 1, text: parsed.text, ...(typeof parsed.html === "string" ? { html: parsed.html } : {}) };
  } catch {
    return null;
  }
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The wire row for z8l_share_commit_as. To and Cc are kept as one recipient list; Bcc never travels. */
export function commitRow(message: Message, face: ThreadFace, key: string, rootKey: string | null, reason: "rule" | "manual") {
  return {
    msg_key: key,
    root_key: rootKey,
    in_reply_to_key: keyOfId(message.rfcInReplyTo),
    subject: face.subject.slice(0, MAX_SUBJECT),
    from_addr: lower(message.from),
    from_name: (message.fromName ?? "").slice(0, 200) || null,
    to_addrs: message.recipientEmails.map(lower).filter((a) => a.includes("@")),
    cc_addrs: [] as string[],
    sent_at: message.sentAt,
    snippet: snippetOf(message),
    reason,
  };
}

export function sanitizeRules(value: unknown): SharedRules {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map(lower).slice(0, 200) : []);
  const r = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return { domains: list(r.domains), emails: list(r.emails), exclusions: list(r.exclusions) };
}

/** Normalize like Postgres (z8l_norm_email): Gmail ignores dots and +tags. */
export function normEmail(email: string): string {
  const e = lower(email);
  const [local, domain] = e.split("@");
  if (!domain) return e;
  if (domain === "gmail.com" || domain === "googlemail.com") return `${local.split("+")[0].replaceAll(".", "")}@gmail.com`;
  return e;
}
