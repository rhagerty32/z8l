import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

export type OutgoingAttachment = {
  filename: string;
  mimeType: string;
  data: Buffer;
};

export type OutgoingAttachmentInput = {
  filename: string;
  mimeType?: string;
  dataURL?: string;
  fileURL?: string;
};

export type Rfc822Args = {
  fromName: string;
  fromEmail: string;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo?: string;
  subject: string;
  body: string;
  htmlBody?: string;
  attachments: OutgoingAttachment[];
  inReplyTo?: string;
  references?: string;
};

export function uniquedEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const email of emails) {
    const key = email.trim().toLowerCase();
    if (!key.includes("@") || seen.has(key)) continue;
    seen.add(key);
    result.push(key);
  }
  return result;
}

export function isHubSpotLoggingAddress(email: string): boolean {
  return email.trim().toLowerCase().endsWith("@bcc.hubspot.com");
}

/**
 * To, Cc and Bcc stay distinct, and HubSpot's logging address can only sit in Bcc.
 * Last line of defence for Gmail send/draft so a renderer mix-up cannot CC that sink.
 */
export function exclusiveRecipientLanes(
  to: string[],
  cc: string[],
  bcc: string[],
): { to: string[]; cc: string[]; bcc: string[] } {
  const toIn = uniquedEmails(to);
  const ccIn = uniquedEmails(cc);
  const bccIn = uniquedEmails(bcc);
  const toOut = toIn.filter((email) => !isHubSpotLoggingAddress(email));
  const toSet = new Set(toOut);
  const ccOut = ccIn.filter((email) => !isHubSpotLoggingAddress(email) && !toSet.has(email));
  const ccSet = new Set(ccOut);
  const hub = uniquedEmails([...toIn, ...ccIn, ...bccIn]).filter(isHubSpotLoggingAddress);
  const bccOut = [...bccIn.filter((email) => !isHubSpotLoggingAddress(email) && !toSet.has(email) && !ccSet.has(email)), ...hub];
  return { to: toOut, cc: ccOut, bcc: bccOut };
}

export function replySubject(subject: string): string {
  const trimmed = subject.trim();
  if (!trimmed) return "";
  if (trimmed.toLowerCase().startsWith("re:")) return trimmed;
  return `Re: ${trimmed}`;
}

export function referencesHeader(existing: string | undefined, messageID: string | undefined): string | undefined {
  const parts = (existing ?? "")
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (messageID) {
    const next = angled(messageID);
    if (!parts.includes(next) && !parts.includes(messageID)) parts.push(next);
  }
  return parts.length ? parts.join(" ") : undefined;
}

export function loadOutgoingAttachments(inputs: OutgoingAttachmentInput[]): OutgoingAttachment[] {
  const result: OutgoingAttachment[] = [];
  for (const input of inputs) {
    const loaded = loadAttachment(input);
    if (!loaded || loaded.data.length === 0) {
      throw new Error(`Could not read “${input.filename}” for sending.`);
    }
    result.push(loaded);
  }
  return result;
}

export function buildRfc822(args: Rfc822Args): Buffer {
  const lanes = exclusiveRecipientLanes(args.to, args.cc, args.bcc);
  const headers: [string, string][] = [
    ["From", mailbox(args.fromName, args.fromEmail)],
    ["To", lanes.to.map((email) => mailbox("", email)).join(", ")],
  ];
  if (lanes.cc.length) headers.push(["Cc", lanes.cc.map((email) => mailbox("", email)).join(", ")]);
  if (lanes.bcc.length) headers.push(["Bcc", lanes.bcc.map((email) => mailbox("", email)).join(", ")]);
  if (args.replyTo?.includes("@")) headers.push(["Reply-To", mailbox("", args.replyTo)]);
  headers.push(
    ["Subject", encodedWord(args.subject)],
    ["Date", rfc2822Date(new Date())],
    ["Message-ID", `<${randomUUID().toLowerCase()}@z8l.app>`],
    ["MIME-Version", "1.0"],
  );
  if (args.inReplyTo) headers.push(["In-Reply-To", angled(args.inReplyTo)]);
  if (args.references) headers.push(["References", args.references]);

  // Preserve the HTML byte-for-byte (typed leading/trailing blank lines
  // included); only a whitespace-only body counts as no HTML part.
  const html = args.htmlBody?.trim() ? args.htmlBody : undefined;
  const altBoundary = `z8l_alt_${randomUUID().replaceAll("-", "")}`;
  const alternative = html ? alternativeParts(args.body, html, altBoundary) : undefined;

  if (args.attachments.length === 0) {
    if (alternative) {
      headers.push(["Content-Type", `multipart/alternative; boundary="${altBoundary}"`]);
      return message(headers, `${alternative}--${altBoundary}--\r\n`);
    }
    headers.push(["Content-Type", 'text/plain; charset="UTF-8"']);
    headers.push(["Content-Transfer-Encoding", "base64"]);
    return message(headers, wrappedBase64(Buffer.from(args.body, "utf8")));
  }

  const boundary = `z8l_${randomUUID().replaceAll("-", "")}`;
  headers.push(["Content-Type", `multipart/mixed; boundary="${boundary}"`]);
  let parts = "";
  if (alternative) {
    parts += `--${boundary}\r\n`;
    parts += `Content-Type: multipart/alternative; boundary="${altBoundary}"\r\n\r\n`;
    parts += alternative;
    parts += `--${altBoundary}--\r\n`;
  } else {
    parts += `--${boundary}\r\n`;
    parts += 'Content-Type: text/plain; charset="UTF-8"\r\n';
    parts += "Content-Transfer-Encoding: base64\r\n\r\n";
    parts += wrappedBase64(Buffer.from(args.body, "utf8"));
    parts += "\r\n";
  }
  for (const attachment of args.attachments) {
    const filename = asciiFilename(attachment.filename);
    parts += `--${boundary}\r\n`;
    parts += `Content-Type: ${attachment.mimeType}; name="${filename}"\r\n`;
    parts += `Content-Disposition: attachment; filename="${filename}"\r\n`;
    parts += "Content-Transfer-Encoding: base64\r\n\r\n";
    parts += wrappedBase64(attachment.data);
    parts += "\r\n";
  }
  parts += `--${boundary}--\r\n`;
  return message(headers, parts);
}

function loadAttachment(input: OutgoingAttachmentInput): OutgoingAttachment | null {
  const fromData = input.dataURL ? parseDataURL(input.dataURL) : null;
  if (fromData) {
    return {
      filename: input.filename,
      mimeType: input.mimeType || fromData.mime,
      data: fromData.data,
    };
  }
  if (!input.fileURL) return null;
  try {
    const path = input.fileURL.startsWith("file:") ? fileURLToPath(input.fileURL) : input.fileURL;
    const data = fs.readFileSync(path);
    return {
      filename: input.filename,
      mimeType: input.mimeType || mimeFromFilename(input.filename),
      data,
    };
  } catch {
    return null;
  }
}

function parseDataURL(value: string): { mime: string; data: Buffer } | null {
  if (!value.startsWith("data:")) return null;
  const comma = value.indexOf(",");
  if (comma < 0) return null;
  const meta = value.slice(5, comma);
  const payload = value.slice(comma + 1);
  const parts = meta.split(";");
  const mime = parts[0] || "application/octet-stream";
  const isBase64 = parts.some((part) => part.toLowerCase() === "base64");
  const data = isBase64
    ? Buffer.from(payload, "base64")
    : Buffer.from(decodeURIComponent(payload), "utf8");
  return { mime, data };
}

function mimeFromFilename(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  const types: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    pdf: "application/pdf",
    txt: "text/plain",
    csv: "text/csv",
    zip: "application/zip",
    json: "application/json",
    html: "text/html",
    htm: "text/html",
  };
  return types[ext] ?? "application/octet-stream";
}

function alternativeParts(plain: string, html: string, boundary: string): string {
  let parts = "";
  parts += `--${boundary}\r\n`;
  parts += 'Content-Type: text/plain; charset="UTF-8"\r\n';
  parts += "Content-Transfer-Encoding: base64\r\n\r\n";
  parts += wrappedBase64(Buffer.from(plain, "utf8"));
  parts += "\r\n";
  parts += `--${boundary}\r\n`;
  parts += 'Content-Type: text/html; charset="UTF-8"\r\n';
  parts += "Content-Transfer-Encoding: base64\r\n\r\n";
  parts += wrappedBase64(Buffer.from(html, "utf8"));
  parts += "\r\n";
  return parts;
}

function message(headers: [string, string][], body: string): Buffer {
  const headerBlock = headers.map(([name, value]) => `${name}: ${value}`).join("\r\n");
  return Buffer.from(`${headerBlock}\r\n\r\n${body}`, "utf8");
}

export function mailbox(name: string, email: string): string {
  const trimmed = name.replace(/[\r\n]+/g, " ").trim();
  if (!trimmed) return email;
  return `${displayPhrase(trimmed)} <${email}>`;
}

/** Characters that cannot sit unquoted in a display name (RFC 5322 specials). */
const NAME_SPECIALS = /[()<>@,;:\\".[\]]/;

/** A display name that other mail clients read back as one name: quoted when it has specials, encoded when it is not ASCII. */
function displayPhrase(name: string): string {
  const encoded = encodedWord(name);
  if (encoded !== name) return encoded;
  if (!NAME_SPECIALS.test(name)) return name;
  return `"${name.replace(/[\\"]/g, "\\$&")}"`;
}

function encodedWord(value: string): string {
  if ([...value].every((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code >= 32 && code < 127;
  })) {
    return value;
  }
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function asciiFilename(filename: string): string {
  const cleaned = filename.replaceAll('"', "").replaceAll("\r", "").replaceAll("\n", "");
  if ([...cleaned].every((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code >= 32 && code < 127;
  })) {
    return cleaned;
  }
  return "attachment";
}

function angled(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("<") && trimmed.endsWith(">")) return trimmed;
  return `<${trimmed}>`;
}

function rfc2822Date(date: Date): string {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n: number) => String(n).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  const tz = `${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`;
  return `${days[date.getDay()]}, ${pad(date.getDate())} ${months[date.getMonth()]} ${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${tz}`;
}

function wrappedBase64(data: Buffer): string {
  const raw = data.toString("base64");
  if (!raw) return "";
  const lines: string[] = [];
  for (let i = 0; i < raw.length; i += 76) {
    lines.push(raw.slice(i, i + 76));
  }
  return lines.join("\r\n");
}
