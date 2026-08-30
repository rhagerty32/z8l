import { createHash } from "node:crypto";
import { decodeBase64Url, decodeBase64UrlText } from "./pkce.js";
import { applyingProfile, parseProfile } from "./personProfile.js";
import type { GmailPayload, GmailThread } from "./gmailApi.js";
import type {
  Attachment,
  Conversation,
  InboxTab,
  Mailbox,
  Message,
  Person,
  PersonColor,
} from "./types.js";

const COLORS: PersonColor[] = ["purple", "green", "yellow", "cyan", "pink", "blue", "orange", "red"];

export function stableUuid(...parts: string[]): string {
  const digest = createHash("sha256").update(parts.join("\u{1e}")).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function hashedColor(value: string): PersonColor {
  const sum = [...Buffer.from(value, "utf8")].reduce((acc, byte) => (acc + byte) | 0, 0);
  return COLORS[sum % COLORS.length]!;
}

export function initialsFrom(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => part[0] ?? "");
  return letters.join("").toUpperCase() || "?";
}

export type MailboxAddr = { name: string | null; email: string };

export function parseList(raw: string): MailboxAddr[] {
  const results: MailboxAddr[] = [];
  let current = "";
  let inQuotes = false;
  for (const character of raw) {
    if (character === '"') {
      inQuotes = !inQuotes;
      current += character;
      continue;
    }
    if (character === "," && !inQuotes) {
      const mailbox = parseMailbox(current);
      if (mailbox) results.push(mailbox);
      current = "";
      continue;
    }
    current += character;
  }
  const mailbox = parseMailbox(current);
  if (mailbox) results.push(mailbox);
  return results;
}

export function parseMailbox(raw: string): MailboxAddr | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const start = trimmed.lastIndexOf("<");
  const end = trimmed.lastIndexOf(">");
  if (start >= 0 && end > start) {
    const email = trimmed.slice(start + 1, end).trim().toLowerCase();
    if (!email.includes("@")) return null;
    const name = trimmed.slice(0, start).trim().replace(/^"|"$/g, "");
    return { name: name || null, email };
  }
  const email = trimmed.toLowerCase();
  if (!email.includes("@")) return null;
  return { name: null, email };
}

export function mailboxFromLabels(labels: Set<string>): Mailbox | null {
  if (labels.has("TRASH")) return "trash";
  if (labels.has("SPAM")) return "spam";
  if (labels.has("DRAFT")) return "drafts";
  if (labels.has("INBOX")) return "inbox";
  if (labels.has("SENT")) return "sent";
  return "archive";
}

export function inboxTabFromLatest(labels: Set<string>, mailbox: Mailbox): InboxTab | null {
  if (mailbox !== "inbox") return null;
  const next = new Set(labels);
  next.add("INBOX");
  if (next.has("TRASH") || next.has("DRAFT")) return null;
  if (next.has("SPAM")) return null;
  if (!next.has("INBOX")) return null;
  if (next.has("CATEGORY_SOCIAL")) return "social";
  if (next.has("CATEGORY_PROMOTIONS")) return "promotions";
  if (next.has("CATEGORY_UPDATES")) return "updates";
  if (next.has("CATEGORY_FORUMS")) return "forums";
  return "primary";
}

function userLabelIDs(labels: Set<string>): string[] {
  return [...labels].filter((id) => id.startsWith("Label_") || id.startsWith("local-")).sort();
}

function remember(mailbox: MailboxAddr | null, people: Map<string, Person>): void {
  if (!mailbox) return;
  const existing = people.get(mailbox.email);
  if (existing) {
    const name = mailbox.name?.trim();
    if (name) {
      existing.name = richerName(existing.name, name, mailbox.email);
      existing.initials = initialsFrom(existing.name);
    }
    return;
  }
  const name = mailbox.name?.trim();
  const display = name || mailbox.email.split("@")[0] || mailbox.email;
  people.set(mailbox.email, {
    name: display,
    email: mailbox.email,
    initials: initialsFrom(display),
    color: hashedColor(mailbox.email),
  });
}

function richerName(current: string, incoming: string, email: string): string {
  const local = email.split("@")[0] ?? email;
  if (!incoming.trim()) return current;
  if (!current.trim() || current === email || current === local) return incoming;
  if (incoming.includes(" ") && !current.includes(" ")) return incoming;
  return current;
}

function headerMap(payload?: GmailPayload): Record<string, string> {
  const map: Record<string, string> = {};
  for (const header of payload?.headers ?? []) {
    map[header.name.toLowerCase()] = header.value;
  }
  return map;
}

export function normalizeRfcMessageID(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const id = raw.trim().replace(/^<|>$/g, "").trim();
  return id || undefined;
}

function decodeParts(payload?: GmailPayload): { plain?: string; html?: string } {
  if (!payload) return {};
  let text: string | undefined;
  let html: string | undefined;
  const walk = (part: GmailPayload) => {
    const mime = (part.mimeType ?? "text/plain").toLowerCase();
    if (mime.startsWith("multipart/")) {
      for (const child of part.parts ?? []) walk(child);
      return;
    }
    const data = part.body?.data;
    if (!data) return;
    const decoded = decodeBase64UrlText(data);
    if (mime === "text/plain" && text === undefined) text = decoded;
    else if (mime === "text/html" && html === undefined) html = decoded;
  };
  walk(payload);
  return { plain: text, html };
}

function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitHtmlQuote(html: string): { visible: string; quoted: string } {
  const markers = [/<div[^>]*class="[^"]*gmail_quote[^"]*"/i, /<blockquote\b/i];
  let idx = -1;
  for (const re of markers) {
    const match = html.search(re);
    if (match >= 0 && (idx < 0 || match < idx)) idx = match;
  }
  if (idx < 0) return { visible: html, quoted: "" };
  return { visible: html.slice(0, idx), quoted: html.slice(idx) };
}

function splitPlainQuote(plain: string): { visible: string; quoted: string } {
  const match = plain.search(/^On .+ wrote:\s*$/m);
  if (match < 0) return { visible: plain, quoted: "" };
  return { visible: plain.slice(0, match).trim(), quoted: plain.slice(match).trim() };
}

const MAX_INLINE_BYTES = 400_000;

function clipMime(payload?: GmailPayload): { body: string; quoted?: string; htmlBody?: string; signatureBody?: string } {
  const parts = decodeParts(payload);
  if (parts.html) {
    const split = splitHtmlQuote(parts.html);
    const peeled = peelHtmlSignature(split.visible || parts.html);
    const plainPeeled = peelPlainSignature(htmlToText(peeled.visible));
    const signature = [htmlToText(peeled.signature), plainPeeled.signature].filter(Boolean).join("\n").trim();
    return {
      body: plainPeeled.body || htmlToText(peeled.visible) || htmlToText(parts.html),
      quoted: htmlToText(split.quoted) || undefined,
      htmlBody: peeled.visible,
      signatureBody: signature || undefined,
    };
  }
  if (parts.plain) {
    const split = splitPlainQuote(parts.plain);
    const peeled = peelPlainSignature(split.visible);
    return {
      body: peeled.body,
      quoted: split.quoted || undefined,
      signatureBody: peeled.signature || undefined,
    };
  }
  return { body: "" };
}

function peelHtmlSignature(html: string): { visible: string; signature: string } {
  const markers = ["z8l-signature", "gmail_signature", "moz-signature", "apple-mail-signature"];
  let earliest = -1;
  const lower = html.toLowerCase();
  for (const marker of markers) {
    const idx = lower.indexOf(marker);
    if (idx < 0) continue;
    const open = html.lastIndexOf("<", idx);
    const start = open >= 0 ? open : idx;
    if (earliest < 0 || start < earliest) earliest = start;
  }
  if (earliest < 0) return { visible: html, signature: "" };
  const visible = html.slice(0, earliest);
  const signature = html.slice(earliest);
  if (visible.replace(/<[^>]+>/g, "").trim().length < 8 && !/z8l-signature/i.test(signature)) {
    return { visible: html, signature: "" };
  }
  return { visible, signature };
}

function peelPlainSignature(text: string): { body: string; signature: string } {
  const lines = text.split("\n");
  let sig = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i] === "-- " || lines[i] === "--") {
      sig = i;
      break;
    }
  }
  if (sig <= 0 || sig < (lines.length * 2) / 3) return { body: text.trim(), signature: "" };
  const body = lines.slice(0, sig).join("\n").trim();
  const signature = lines.slice(sig + 1).join("\n").trim();
  if (body.length < 8) return { body: text.trim(), signature: "" };
  return { body, signature };
}

function headerOf(part: GmailPayload, name: string): string {
  return headerMap(part)[name] ?? "";
}

function contentIdOf(part: GmailPayload): string | null {
  const raw = headerOf(part, "content-id").trim();
  if (!raw) return null;
  return raw.replace(/^<|>$/g, "").trim().toLowerCase() || null;
}

function collectCidData(payload?: GmailPayload): Map<string, { mime: string; base64: string }> {
  const map = new Map<string, { mime: string; base64: string }>();
  if (!payload) return map;
  const walk = (part: GmailPayload) => {
    const mime = (part.mimeType ?? "application/octet-stream").toLowerCase();
    if (mime.startsWith("multipart/")) {
      for (const child of part.parts ?? []) walk(child);
      return;
    }
    const cid = contentIdOf(part);
    const data = part.body?.data;
    if (!cid || !data) return;
    if (!mime.startsWith("image/")) return;
    const bytes = decodeBase64Url(data);
    if (bytes.length === 0 || bytes.length > MAX_INLINE_BYTES) return;
    const dataUrl = { mime: mime.split(";")[0] ?? mime, base64: bytes.toString("base64") };
    map.set(cid, dataUrl);
    const local = cid.split("@")[0];
    if (local && !map.has(local)) map.set(local, dataUrl);
  };
  walk(payload);
  return map;
}

function normalizeCid(raw: string): string {
  let cid = raw.replace(/^<|>$/g, "").trim().toLowerCase();
  try {
    cid = decodeURIComponent(cid);
  } catch {
    /* keep */
  }
  return cid;
}

function rewriteCidImages(
  html: string,
  cids: Map<string, { mime: string; base64: string }>,
): { html: string; inlined: Set<string> } {
  const inlined = new Set<string>();
  if (!cids.size) return { html, inlined };
  const next = html.replace(
    /\bsrc\s*=\s*(["']?)cid:([^"'>\s]+)\1/gi,
    (match, quote: string, raw: string) => {
      const cid = normalizeCid(raw);
      const part = cids.get(cid) ?? cids.get(cid.split("@")[0] ?? "");
      if (!part) return match;
      inlined.add(cid);
      const local = cid.split("@")[0];
      if (local) inlined.add(local);
      const q = quote || '"';
      return `src=${q}data:${part.mime};base64,${part.base64}${q}`;
    },
  );
  return { html: next, inlined };
}

function collectAttachments(
  payload: GmailPayload | undefined,
  messageID: string,
  accountEmail: string,
  inlinedCids: Set<string>,
): Attachment[] {
  if (!payload) return [];
  const result: Attachment[] = [];
  const walk = (part: GmailPayload) => {
    const mime = (part.mimeType ?? "").toLowerCase();
    if (mime.startsWith("multipart/")) {
      for (const child of part.parts ?? []) walk(child);
      return;
    }
    const cid = contentIdOf(part);
    if (cid && (inlinedCids.has(cid) || inlinedCids.has(cid.split("@")[0] ?? ""))) return;
    const filename = part.filename?.trim();
    const attachmentId = part.body?.attachmentId;
    if (!filename && !attachmentId) return;
    if (!filename) return;
    const kind: Attachment["kind"] = mime.startsWith("image/") ? "image" : "file";
    result.push({
      id: stableUuid("att", accountEmail, messageID, filename, attachmentId ?? ""),
      filename,
      byteCount: part.body?.size ?? 0,
      kind,
      gmailAttachmentID: attachmentId,
      gmailMessageID: messageID,
    });
  };
  walk(payload);
  return result;
}

export type MappedMail = {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  people: Person[];
  droppedConversationIDs: string[];
};

export function mapThreads(
  threads: GmailThread[],
  accountEmail: string,
  isPartial: boolean,
): MappedMail {
  const conversations: Conversation[] = [];
  const messages: Record<string, Message[]> = {};
  const people = new Map<string, Person>();
  const dropped: string[] = [];
  for (const thread of threads) {
    const mapped = mapThread(thread, accountEmail, people, isPartial);
    if (!mapped) {
      dropped.push(stableUuid("thread", accountEmail, thread.id));
      continue;
    }
    conversations.push(mapped.conversation);
    messages[mapped.conversation.id] = mapped.messages;
  }
  return {
    conversations,
    messages,
    people: [...people.values()],
    droppedConversationIDs: dropped,
  };
}

function mapThread(
  thread: GmailThread,
  accountEmail: string,
  people: Map<string, Person>,
  isPartial: boolean,
): { conversation: Conversation; messages: Message[] } | null {
  const gmailMessages = [...(thread.messages ?? [])].sort(
    (a, b) => Number(a.internalDate ?? "0") - Number(b.internalDate ?? "0"),
  );
  if (gmailMessages.length === 0) return null;
  const conversationID = stableUuid("thread", accountEmail, thread.id);
  const mapped: Message[] = [];
  const participants = new Set<string>([accountEmail.toLowerCase()]);
  let subject = "";
  let unread = false;
  const allLabels = new Set<string>();

  for (const gmail of gmailMessages) {
    const headers = headerMap(gmail.payload);
    if (!subject) subject = headers.subject ?? "";
    const from = parseMailbox(headers.from ?? "");
    const to = parseList(headers.to ?? "");
    const cc = parseList(headers.cc ?? "");
    const fromEmail = from?.email ?? accountEmail.toLowerCase();
    remember(from, people);
    for (const addr of [...to, ...cc]) remember(addr, people);
    const recipients = [...to, ...cc].map((addr) => addr.email);
    participants.add(fromEmail);
    for (const email of recipients) participants.add(email);
    const labels = new Set(gmail.labelIds ?? []);
    for (const label of labels) allLabels.add(label);
    if (labels.has("UNREAD")) unread = true;
    const sentAt = gmail.internalDate
      ? new Date(Number(gmail.internalDate)).toISOString()
      : new Date().toISOString();

    if (isPartial) {
      const snippet = (gmail.snippet ?? "").replaceAll("\n", " ").trim();
      mapped.push({
        id: stableUuid("msg", accountEmail, gmail.id),
        conversationID,
        from: fromEmail,
        sentAt,
        body: snippet,
        recipientEmails: recipients,
        attachments: [],
        gmailMessageID: gmail.id,
        rfcMessageID: normalizeRfcMessageID(headers["message-id"]),
        isPartial: true,
      });
      continue;
    }

    const clipped = clipMime(gmail.payload);
    const cidData = collectCidData(gmail.payload);
    const rewritten = clipped.htmlBody ? rewriteCidImages(clipped.htmlBody, cidData) : { html: "", inlined: new Set<string>() };
    mapped.push({
      id: stableUuid("msg", accountEmail, gmail.id),
      conversationID,
      from: fromEmail,
      sentAt,
      body: clipped.body,
      recipientEmails: recipients,
      attachments: collectAttachments(gmail.payload, gmail.id, accountEmail, rewritten.inlined),
      gmailMessageID: gmail.id,
      rfcMessageID: normalizeRfcMessageID(headers["message-id"]),
      quotedBody: clipped.quoted,
      signatureBody: clipped.signatureBody,
      isPartial: false,
      htmlBody: rewritten.html || clipped.htmlBody,
    });
    if (clipped.signatureBody) {
      const person = people.get(fromEmail);
      if (person) {
        people.set(
          fromEmail,
          applyingProfile(person, parseProfile(clipped.signatureBody, person.name, fromEmail), clipped.signatureBody),
        );
      }
    }
  }

  const last = mapped.at(-1);
  const mailbox = mailboxFromLabels(allLabels);
  if (!last || !mailbox) return null;
  const latestLabels = new Set(gmailMessages.at(-1)?.labelIds ?? []);
  const conversation: Conversation = {
    id: conversationID,
    accountID: accountEmail,
    mailbox,
    inboxTab: inboxTabFromLatest(latestLabels, mailbox),
    subject,
    participantEmails: [...participants],
    lastMessageAt: last.sentAt,
    unread,
    localTitle: null,
    pinnedAt: null,
    gmailThreadID: thread.id,
    userLabelIDs: userLabelIDs(allLabels),
  };
  return { conversation, messages: mapped };
}

export function accountFromProfile(email: string, name: string): {
  email: string;
  displayName: string;
  color: PersonColor;
} {
  return {
    email,
    displayName: name || email.split("@")[0] || email,
    color: hashedColor(email),
  };
}
