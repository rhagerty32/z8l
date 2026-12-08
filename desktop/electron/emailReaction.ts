import { randomUUID } from "node:crypto";
import type { GmailPayload } from "./gmailApi.js";
import { decodeBase64UrlText } from "./pkce.js";
import { mailbox, replySubject } from "./gmailOutgoing.js";

function normalizeRfcMessageID(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const id = raw.trim().replace(/^<|>$/g, "").trim();
  return id || undefined;
}

/**
 * Gmail emoji reactions (https://developers.google.com/workspace/gmail/reactions/format).
 * A reaction is a normal reply in the thread with a `text/vnd.google.email-reaction+json` part,
 * `{"version":1,"emoji":"👍"}`, between the text/plain and text/html fallbacks, and an In-Reply-To
 * holding the single Message-ID of the message it reacts to.
 */
export const REACTION_MIME = "text/vnd.google.email-reaction+json";

export function isSingleEmoji(value: unknown): value is string {
  if (typeof value !== "string" || !value) return false;
  try {
    return new RegExp("^\\p{RGI_Emoji}$", "v").test(value);
  } catch {
    return false;
  }
}

/** Gmail's checks: valid JSON, integer version 1, exactly one emoji. */
export function parseReactionJson(text: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { version, emoji } = value as { version?: unknown; emoji?: unknown };
  if (version !== 1) return null;
  return isSingleEmoji(emoji) ? emoji : null;
}

function partHeader(part: GmailPayload, name: string): string {
  const lower = name.toLowerCase();
  return part.headers?.find((header) => header.name.toLowerCase() === lower)?.value ?? "";
}

function isAttachmentPart(part: GmailPayload): boolean {
  return /^\s*attachment/i.test(partHeader(part, "content-disposition"));
}

/** The valid reaction emoji in this payload's tree, or null. */
export function findReactionEmoji(payload: GmailPayload | undefined): string | null {
  if (!payload) return null;
  const mime = (payload.mimeType ?? "").toLowerCase().split(";")[0]!.trim();
  if (mime === REACTION_MIME && !isAttachmentPart(payload)) {
    const data = payload.body?.data;
    if (!data) return null;
    return parseReactionJson(decodeBase64UrlText(data));
  }
  if (!mime.startsWith("multipart/")) return null;
  for (const child of payload.parts ?? []) {
    const found = findReactionEmoji(child);
    if (found) return found;
  }
  return null;
}

/** True when the part tree names the reaction type, even without the body (the "files" fetch). */
export function hasReactionPartType(payload: GmailPayload | undefined): boolean {
  if (!payload) return false;
  const mime = (payload.mimeType ?? "").toLowerCase();
  if (mime.startsWith(REACTION_MIME) && !isAttachmentPart(payload)) return true;
  return (payload.parts ?? []).some((child) => hasReactionPartType(child));
}

/**
 * Metadata syncs have no parts, so a reaction is recognised by Gmail's plain-text fallback, which the
 * snippet starts with: the emoji, then "<name> reacted via Gmail". Needs an In-Reply-To too.
 */
export function snippetLooksLikeReaction(snippet: string | undefined): string | null {
  if (!snippet) return null;
  const text = snippet.replace(/\s+/g, " ").trim();
  const match = /^(\S{1,16}?)\s+.{0,120}?\b(?:reacted (?:via|with) Gmail|reacted via z8l)\b/iu.exec(text);
  if (!match) return null;
  const emoji = match[1]!;
  return isSingleEmoji(emoji) ? emoji : null;
}

/** The single Message-ID in an In-Reply-To header, normalized. */
export function singleInReplyTo(raw: string | undefined): string | undefined {
  const ids = (raw ?? "").match(/<[^<>\s]+>/g) ?? [];
  if (ids.length === 1) return normalizeRfcMessageID(ids[0]);
  if (ids.length === 0) {
    const trimmed = (raw ?? "").trim();
    return trimmed && !/\s/.test(trimmed) ? normalizeRfcMessageID(trimmed) : undefined;
  }
  return undefined;
}

export type ReactionRfc822Args = {
  fromName: string;
  fromEmail: string;
  to: string[];
  cc: string[];
  subject: string;
  emoji: string;
  /** RFC Message-ID of the message being reacted to. */
  inReplyTo: string;
  references?: string;
  messageID?: string;
  date?: Date;
};

export function reactionPlainText(emoji: string, fromName: string): string {
  return `${emoji}\n\n${fromName.trim() || "Someone"} reacted via z8l`;
}

export function reactionHtml(emoji: string, fromName: string): string {
  const name = escapeHtml(fromName.trim() || "Someone");
  return `<div dir="ltr"><p style="font-size:50px;margin-top:0;margin-bottom:0">${escapeHtml(emoji)}</p><p>${name} reacted via z8l</p></div>`;
}

export function buildReactionRfc822(args: ReactionRfc822Args): Buffer {
  if (!isSingleEmoji(args.emoji)) throw new Error("A reaction needs exactly one emoji.");
  const target = normalizeRfcMessageID(args.inReplyTo);
  if (!target) throw new Error("A reaction needs the Message-ID of the message it reacts to.");
  const boundary = `z8l_reaction_${randomUUID().replaceAll("-", "")}`;
  const headers: [string, string][] = [
    ["From", mailbox(args.fromName, args.fromEmail)],
    ["To", args.to.map((email) => mailbox("", email)).join(", ")],
  ];
  if (args.cc.length) headers.push(["Cc", args.cc.map((email) => mailbox("", email)).join(", ")]);
  headers.push(
    ["Subject", encodedWord(replySubject(args.subject))],
    ["Date", rfc2822Date(args.date ?? new Date())],
    ["Message-ID", args.messageID ?? `<${randomUUID().toLowerCase()}@z8l.app>`],
    ["MIME-Version", "1.0"],
    ["In-Reply-To", `<${target}>`],
  );
  const references = referencesWith(args.references, target);
  headers.push(["References", references]);
  headers.push(["Content-Type", `multipart/alternative; boundary="${boundary}"`]);

  const json = JSON.stringify({ version: 1, emoji: args.emoji });
  let body = "";
  body += part(boundary, 'text/plain; charset="UTF-8"', reactionPlainText(args.emoji, args.fromName));
  body += part(boundary, `${REACTION_MIME}; charset="UTF-8"`, json);
  body += part(boundary, 'text/html; charset="UTF-8"', reactionHtml(args.emoji, args.fromName));
  body += `--${boundary}--\r\n`;
  const headerBlock = headers.map(([name, value]) => `${name}: ${value}`).join("\r\n");
  return Buffer.from(`${headerBlock}\r\n\r\n${body}`, "utf8");
}

function part(boundary: string, contentType: string, text: string): string {
  return `--${boundary}\r\nContent-Type: ${contentType}\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap(Buffer.from(text, "utf8").toString("base64"))}\r\n`;
}

function referencesWith(existing: string | undefined, target: string): string {
  const parts = (existing ?? "")
    .split(/\s+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => (item.startsWith("<") ? item : `<${item}>`));
  const angled = `<${target}>`;
  if (!parts.includes(angled)) parts.push(angled);
  return parts.join(" ");
}

function wrap(raw: string): string {
  const lines: string[] = [];
  for (let i = 0; i < raw.length; i += 76) lines.push(raw.slice(i, i + 76));
  return lines.join("\r\n");
}

function encodedWord(value: string): string {
  if ([...value].every((ch) => (ch.codePointAt(0) ?? 0) >= 32 && (ch.codePointAt(0) ?? 0) < 127)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function rfc2822Date(date: Date): string {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n: number) => String(n).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return `${days[date.getDay()]}, ${pad(date.getDate())} ${months[date.getMonth()]} ${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`;
}
