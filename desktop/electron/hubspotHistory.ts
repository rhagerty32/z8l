import { createHash } from "node:crypto";
import { attachmentOverLimit, attachmentTooLargeMessage } from "./attachmentLimit.js";
import { queuedHubSpotFetch } from "./crmQuota.js";
import {
  capBody,
  finishCrmHistory,
  htmlToText,
  parseTimestamp,
  splitAddresses,
  type CrmAttachment,
  type CrmEmail,
} from "./crmHistory.js";

const BASE = "https://api.hubapi.com";

type FetchImpl = (input: string | URL, init?: RequestInit) => Promise<Response>;

const defaultFetch: FetchImpl = (input, init) => queuedHubSpotFetch(input, init);

async function hubJson<T>(
  token: string,
  path: string,
  init: RequestInit,
  fetchImpl: FetchImpl,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetchImpl(`${BASE}${path}`, { ...init, headers });
  if (res.status === 401) {
    throw Object.assign(new Error("HubSpot token was rejected. Check the private app token."), {
      status: res.status,
    });
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let message = body.trim() || `HubSpot request failed (${res.status}).`;
    try {
      const parsed = JSON.parse(body) as { message?: string };
      if (parsed.message) message = parsed.message;
    } catch {
      /* keep raw body */
    }
    throw Object.assign(new Error(message), { status: res.status });
  }
  return (await res.json()) as T;
}

const EMAIL_HISTORY_PROPERTIES = [
  "hs_timestamp",
  "hs_email_direction",
  "hs_email_subject",
  "hs_email_text",
  "hs_email_html",
  "hs_email_headers",
  "hs_email_message_id",
  "hs_email_thread_id",
  "hs_in_reply_to_engagement_id",
  "hs_email_from_email",
  "hs_email_to_email",
  "hs_email_cc_email",
  "hs_email_bcc_email",
  "hubspot_owner_id",
  "hs_attachment_ids",
];

type HeaderPerson = { email?: string; firstName?: string; lastName?: string };

export type HubSpotEmailHeaders = {
  from?: HeaderPerson;
  to?: HeaderPerson[];
  cc?: HeaderPerson[];
  messageId: string;
  inReplyTo: string;
  references: string[];
};

function headerAddresses(list: HeaderPerson[] | undefined): string[] {
  return (list ?? []).map((item) => item.email ?? "").filter(Boolean);
}

function headerString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** All `<id@host>` tokens in a header value, in order. */
function messageIdTokens(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => messageIdTokens(item));
  const raw = headerString(value);
  if (!raw) return [];
  const angled = raw.match(/<[^<>\s]+>/g);
  if (angled) return angled;
  return raw.split(/\s+/).filter(Boolean);
}

/**
 * Parse `hs_email_headers`. HubSpot stores a JSON object
 * ({ from: {email, firstName, lastName}, to: [...], cc: [...] }) and, for
 * mail it synced rather than composed, may also carry threading ids under
 * "message-id" / "in-reply-to" / "references" (casing varies). A raw RFC
 * header block is handled too, so either shape yields the same fields.
 */
export function parseHubSpotEmailHeaders(raw: string | null | undefined): HubSpotEmailHeaders {
  const out: HubSpotEmailHeaders = { messageId: "", inReplyTo: "", references: [] };
  const value = (raw ?? "").trim();
  if (!value) return out;
  let parsed: Record<string, unknown> | null = null;
  try {
    const json = JSON.parse(value) as unknown;
    if (json && typeof json === "object" && !Array.isArray(json)) {
      parsed = json as Record<string, unknown>;
    }
  } catch {
    /* fall through to raw-header parsing */
  }
  if (parsed) {
    const byLowerKey = new Map<string, unknown>();
    for (const [key, entry] of Object.entries(parsed)) {
      byLowerKey.set(key.toLowerCase().replace(/_/g, "-"), entry);
    }
    const person = (entry: unknown): HeaderPerson | undefined =>
      entry && typeof entry === "object" ? (entry as HeaderPerson) : undefined;
    const people = (entry: unknown): HeaderPerson[] | undefined =>
      Array.isArray(entry)
        ? entry.filter((item) => item && typeof item === "object")
        : undefined;
    out.from = person(byLowerKey.get("from"));
    out.to = people(byLowerKey.get("to"));
    out.cc = people(byLowerKey.get("cc"));
    out.messageId =
      messageIdTokens(byLowerKey.get("message-id") ?? byLowerKey.get("messageid"))[0] ?? "";
    out.inReplyTo =
      messageIdTokens(byLowerKey.get("in-reply-to") ?? byLowerKey.get("inreplyto"))[0] ?? "";
    out.references = messageIdTokens(byLowerKey.get("references"));
    return out;
  }
  // Raw header block: unfold continuation lines, then read the fields we use.
  const unfolded = value.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z-]+):\s*(.*)$/);
    if (!match) continue;
    const name = match[1]!.toLowerCase();
    const body = match[2]!;
    if (name === "message-id") out.messageId = messageIdTokens(body)[0] ?? out.messageId;
    else if (name === "in-reply-to") out.inReplyTo = messageIdTokens(body)[0] ?? out.inReplyTo;
    else if (name === "references") out.references = messageIdTokens(body);
    else if (name === "from") {
      const angled = body.match(/^(.*?)<([^<>\s]+@[^<>\s]+)>/);
      out.from = angled
        ? { email: angled[2], firstName: angled[1]!.replace(/^"|"$/g, "").trim() }
        : { email: body.trim() };
    }
  }
  return out;
}

/** Map one HubSpot email engagement's properties to the shared CRM shape. */
export function hubSpotEmailFromProperties(
  id: string,
  props: Record<string, string | null> | undefined,
): CrmEmail {
  const html = capBody(props?.hs_email_html ?? "");
  let text = capBody(props?.hs_email_text ?? "");
  if (!text && html) text = capBody(htmlToText(html));
  const headers = parseHubSpotEmailHeaders(props?.hs_email_headers);
  const fromName = [headers.from?.firstName, headers.from?.lastName]
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join(" ");
  const directionRaw = (props?.hs_email_direction ?? "").toUpperCase();
  const attachmentIds = [
    ...new Set(
      (props?.hs_attachment_ids ?? "")
        .split(";")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
  const to = splitAddresses(props?.hs_email_to_email);
  const cc = splitAddresses(props?.hs_email_cc_email);
  return {
    source: "hubspot",
    id,
    subject: props?.hs_email_subject ?? "",
    text,
    html,
    direction:
      directionRaw === "INCOMING_EMAIL"
        ? "inbound"
        : directionRaw === "EMAIL" ||
            directionRaw === "OUTGOING_EMAIL" ||
            directionRaw === "FORWARDED_EMAIL"
          ? "outbound"
          : "",
    from: props?.hs_email_from_email || headers.from?.email || "",
    fromName: fromName || undefined,
    messageId: props?.hs_email_message_id?.trim() || headers.messageId || undefined,
    inReplyTo: headers.inReplyTo || undefined,
    references: headers.references.length ? headers.references : undefined,
    threadId: props?.hs_email_thread_id?.trim() || undefined,
    inReplyToEngagementId: props?.hs_in_reply_to_engagement_id?.trim() || undefined,
    to: to.length ? to : headerAddresses(headers.to),
    cc: cc.length ? cc : headerAddresses(headers.cc),
    timestamp: parseTimestamp(props?.hs_timestamp),
    // Without sales-email-read HubSpot returns the engagement with the body
    // withheld rather than erroring; surface that instead of a blank email.
    redacted: !text && !html,
    attachmentCount: attachmentIds.length,
    attachments: attachmentIds.map((id) => ({
      id,
      filename: "HubSpot attachment",
      byteCount: 0,
    })),
  };
}

type HubSpotFileRaw = {
  id?: string | number;
  name?: string;
  path?: string;
  size?: number;
  type?: string;
  extension?: string;
  width?: number;
  height?: number;
};

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  avif: "image/avif",
  svg: "image/svg+xml",
  heic: "image/heic",
  tif: "image/tiff",
  tiff: "image/tiff",
  txt: "text/plain",
  csv: "text/csv",
  md: "text/markdown",
  json: "application/json",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

export function hubSpotMimeType(extension: string | undefined, fileType?: string): string {
  const ext = (extension ?? "").trim().toLowerCase().replace(/^\./, "");
  if (MIME_BY_EXTENSION[ext]) return MIME_BY_EXTENSION[ext]!;
  if ((fileType ?? "").toUpperCase() === "IMG") return "image/*";
  if ((fileType ?? "").toUpperCase() === "AUDIO") return "audio/*";
  if ((fileType ?? "").toUpperCase() === "MOVIE") return "video/*";
  return "application/octet-stream";
}

function hubSpotFilename(name: string | undefined, extension: string | undefined, path?: string): string {
  const ext = (extension ?? "").trim().toLowerCase().replace(/^\./, "");
  let filename = (name ?? "").trim();
  if (!filename && path) filename = path.split("/").filter(Boolean).pop() ?? "";
  if (!filename) filename = "HubSpot attachment";
  if (ext && !filename.toLowerCase().endsWith(`.${ext}`)) filename = `${filename}.${ext}`;
  return filename;
}

/** Map one HubSpot Files API object to attachment metadata. */
export function hubSpotAttachmentFromFile(raw: HubSpotFileRaw, fallbackId: string): CrmAttachment {
  const extension = (raw.extension ?? "").trim().toLowerCase().replace(/^\./, "") || undefined;
  const fileType = (raw.type ?? "").trim().toUpperCase() || undefined;
  return {
    id: String(raw.id ?? fallbackId),
    filename: hubSpotFilename(raw.name, extension, raw.path),
    byteCount: typeof raw.size === "number" && Number.isFinite(raw.size) ? raw.size : 0,
    extension,
    mimeType: hubSpotMimeType(extension, fileType),
    fileType,
    width: typeof raw.width === "number" && raw.width > 0 ? raw.width : undefined,
    height: typeof raw.height === "number" && raw.height > 0 ? raw.height : undefined,
  };
}

export const HUBSPOT_FILES_SCOPE_MESSAGE =
  "Couldn't read this file from HubSpot. Add the files.read and files.ui_hidden.read scopes to the HubSpot private app, then try again. Sensitive or deleted files stay unavailable.";

function hubSpotFileError(error: unknown): string {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 401) return "HubSpot token was rejected. Check the private app token.";
  if (status === 403 || status === 404) return HUBSPOT_FILES_SCOPE_MESSAGE;
  return error instanceof Error && error.message
    ? `Couldn't read this file from HubSpot. ${error.message}`
    : HUBSPOT_FILES_SCOPE_MESSAGE;
}

/* Metadata only, keyed by immutable file id. Bytes and signed URLs are never
   cached. Errors are not cached, so adding a scope takes effect on refresh. */
const fileMetadataCache = new Map<string, CrmAttachment>();

function tokenCacheKey(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

async function hubSpotFileMetadata(
  token: string,
  id: string,
  fetchImpl: FetchImpl,
): Promise<CrmAttachment> {
  const cacheKey = `${tokenCacheKey(token)}:${id}`;
  const cached = fileMetadataCache.get(cacheKey);
  if (cached) return cached;
  const raw = await hubJson<HubSpotFileRaw>(
    token,
    `/files/v3/files/${encodeURIComponent(id)}`,
    {},
    fetchImpl,
  );
  const mapped = hubSpotAttachmentFromFile(raw, id);
  if (fileMetadataCache.size >= 500) fileMetadataCache.clear();
  fileMetadataCache.set(cacheKey, mapped);
  return mapped;
}

/**
 * Fill in filenames/sizes/types for hs_attachment_ids via the Files API.
 * Email attachments are usually HIDDEN_PRIVATE, hence files.ui_hidden.read.
 * A missing scope degrades each file to an unavailable stub; it never sinks
 * the email history itself.
 */
export async function enrichHubSpotAttachments(
  emails: CrmEmail[],
  token: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<CrmEmail[]> {
  const ids = [
    ...new Set(emails.flatMap((email) => (email.attachments ?? []).map((file) => file.id))),
  ];
  if (!ids.length) return emails;
  const byId = new Map<string, CrmAttachment>();
  let cursor = 0;
  const workers = Array.from({ length: Math.min(6, ids.length) }, async () => {
    while (cursor < ids.length) {
      const id = ids[cursor++]!;
      if (!/^\d+$/.test(id)) {
        byId.set(id, {
          id,
          filename: "HubSpot attachment",
          byteCount: 0,
          unavailableReason: HUBSPOT_FILES_SCOPE_MESSAGE,
        });
        continue;
      }
      try {
        byId.set(id, await hubSpotFileMetadata(token, id, fetchImpl));
      } catch (error) {
        byId.set(id, {
          id,
          filename: "HubSpot attachment",
          byteCount: 0,
          unavailableReason: hubSpotFileError(error),
        });
      }
    }
  });
  await Promise.all(workers);
  return emails.map((email) =>
    email.attachments?.length
      ? { ...email, attachments: email.attachments.map((file) => byId.get(file.id) ?? file) }
      : email,
  );
}

export type HubSpotAttachmentResult = {
  dataURL: string;
  byteCount: number;
  mimeType: string;
  sha256?: string;
  error?: string;
};

type HubSpotSignedUrl = HubSpotFileRaw & {
  url?: string;
  expiresAt?: string;
};

/**
 * Fetch attachment bytes through a fresh signed URL. The signed URL stays in
 * the main process and is never returned, logged, cached, or opened in a
 * browser; the renderer receives the same data-URL shape as Gmail fetches.
 */
export async function hubspotAttachmentWithToken(
  fileId: string,
  token: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<HubSpotAttachmentResult> {
  const id = fileId.trim();
  if (!/^\d+$/.test(id)) {
    return { dataURL: "", byteCount: 0, mimeType: "", error: HUBSPOT_FILES_SCOPE_MESSAGE };
  }
  let signed: HubSpotSignedUrl;
  try {
    signed = await hubJson<HubSpotSignedUrl>(
      token,
      `/files/v3/files/${encodeURIComponent(id)}/signed-url?expirationSeconds=300`,
      {},
      fetchImpl,
    );
  } catch (error) {
    return { dataURL: "", byteCount: 0, mimeType: "", error: hubSpotFileError(error) };
  }
  const extension = (signed.extension ?? "").trim().toLowerCase().replace(/^\./, "") || undefined;
  const filename = hubSpotFilename(signed.name, extension);
  const mimeType = hubSpotMimeType(extension, signed.type);
  const declaredSize = typeof signed.size === "number" ? signed.size : 0;
  if (attachmentOverLimit(declaredSize)) {
    return {
      dataURL: "",
      byteCount: declaredSize,
      mimeType,
      error: attachmentTooLargeMessage(filename, declaredSize, "HubSpot"),
    };
  }
  if (!signed.url || !signed.url.startsWith("https://")) {
    return { dataURL: "", byteCount: declaredSize, mimeType, error: HUBSPOT_FILES_SCOPE_MESSAGE };
  }
  let response: Response;
  try {
    response = await fetchImpl(signed.url);
  } catch {
    return {
      dataURL: "",
      byteCount: declaredSize,
      mimeType,
      error: "Couldn't download this file from HubSpot. Check the connection and try again.",
    };
  }
  if (!response.ok) {
    return {
      dataURL: "",
      byteCount: declaredSize,
      mimeType,
      error:
        response.status === 403 || response.status === 404
          ? HUBSPOT_FILES_SCOPE_MESSAGE
          : `Couldn't download this file from HubSpot (${response.status}).`,
    };
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) {
    return { dataURL: "", byteCount: 0, mimeType, error: HUBSPOT_FILES_SCOPE_MESSAGE };
  }
  if (attachmentOverLimit(bytes.length)) {
    return {
      dataURL: "",
      byteCount: bytes.length,
      mimeType,
      error: attachmentTooLargeMessage(filename, bytes.length, "HubSpot"),
    };
  }
  return {
    dataURL: `data:${mimeType};base64,${bytes.toString("base64")}`,
    byteCount: bytes.length,
    mimeType,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

type SearchHit = { id: string; properties?: Record<string, string | null> };

export type HubSpotRecordKind = "contact" | "company" | "deal";
const RECORD_PLURAL: Record<HubSpotRecordKind, string> = {
  contact: "contacts",
  company: "companies",
  deal: "deals",
};

async function associatedEmailIds(
  token: string,
  fromPlural: string,
  id: string,
  fetchImpl: FetchImpl,
): Promise<string[]> {
  const associations = await hubJson<{ results?: { toObjectId: number | string }[] }>(
    token,
    `/crm/v4/objects/${fromPlural}/${encodeURIComponent(id)}/associations/emails?limit=100`,
    {},
    fetchImpl,
  );
  return [...new Set((associations.results ?? []).map((row) => String(row.toObjectId)))];
}

async function batchReadEmails(
  token: string,
  ids: string[],
  fetchImpl: FetchImpl,
): Promise<CrmEmail[]> {
  const unique = [...new Set(ids)];
  const emails: CrmEmail[] = [];
  // Batch read caps at 100 inputs.
  for (let i = 0; i < unique.length; i += 100) {
    const batch = await hubJson<{ results?: SearchHit[] }>(
      token,
      "/crm/v3/objects/emails/batch/read",
      {
        method: "POST",
        body: JSON.stringify({
          properties: EMAIL_HISTORY_PROPERTIES,
          inputs: unique.slice(i, i + 100).map((id) => ({ id })),
        }),
      },
      fetchImpl,
    );
    for (const hit of batch.results ?? []) {
      emails.push(hubSpotEmailFromProperties(hit.id, hit.properties));
    }
  }
  return enrichHubSpotAttachments(finishCrmHistory(emails), token, fetchImpl);
}

/** Read-only emails associated with one HubSpot contact/company/deal. */
export async function hubspotRecordEmailsWithToken(
  kind: HubSpotRecordKind,
  id: string,
  token: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<CrmEmail[]> {
  const recordId = id.trim();
  if (!recordId) return [];
  const ids = await associatedEmailIds(token, RECORD_PLURAL[kind], recordId, fetchImpl);
  if (!ids.length) return [];
  return batchReadEmails(token, ids, fetchImpl);
}

/**
 * Read-only full-text search over HubSpot email engagements (subject/body/
 * addresses as HubSpot indexes them). Needs sales-email-read for bodies;
 * without it results still list with redacted bodies.
 */
export async function hubspotSearchEmailsWithToken(
  query: string,
  token: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<CrmEmail[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const found = await hubJson<{ results?: SearchHit[] }>(
    token,
    "/crm/v3/objects/emails/search",
    {
      method: "POST",
      body: JSON.stringify({
        query: q,
        limit: 20,
        properties: EMAIL_HISTORY_PROPERTIES,
        sorts: [{ propertyName: "hs_timestamp", direction: "DESCENDING" }],
      }),
    },
    fetchImpl,
  );
  return enrichHubSpotAttachments(
    finishCrmHistory(
      (found.results ?? []).map((hit) => hubSpotEmailFromProperties(hit.id, hit.properties)),
    ),
    token,
    fetchImpl,
  );
}

/**
 * The thread around one email engagement. HubSpot stamps every logged
 * message with hs_email_thread_id (verified live: one RFQ chain of 14
 * engagements shares a single thread id, while same-subject outreach to
 * different recipients gets distinct ids), so search that id for the full
 * conversation. Association expansion is only the fallback for engagements
 * with no thread id — associations alone miss mail (a deal can have zero
 * associated emails while its thread lives on contacts).
 */
export async function hubspotEmailThreadWithToken(
  emailId: string,
  token: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<CrmEmail[]> {
  const id = emailId.trim();
  if (!id) return [];
  const seed = await batchReadEmails(token, [id], fetchImpl).catch(() => [] as CrmEmail[]);
  const threadId = seed[0]?.threadId;
  if (threadId) {
    const found = await hubJson<{ results?: SearchHit[] }>(
      token,
      "/crm/v3/objects/emails/search",
      {
        method: "POST",
        body: JSON.stringify({
          filterGroups: [
            { filters: [{ propertyName: "hs_email_thread_id", operator: "EQ", value: threadId }] },
          ],
          limit: 100,
          properties: EMAIL_HISTORY_PROPERTIES,
          sorts: [{ propertyName: "hs_timestamp", direction: "ASCENDING" }],
        }),
      },
      fetchImpl,
    ).catch(() => ({ results: [] as SearchHit[] }));
    const emails = (found.results ?? []).map((hit) =>
      hubSpotEmailFromProperties(hit.id, hit.properties),
    );
    if (emails.length) {
      return enrichHubSpotAttachments(finishCrmHistory([...emails, ...seed]), token, fetchImpl);
    }
  }
  const ids = new Set<string>([id]);
  for (const plural of ["contacts", "companies", "deals"]) {
    const associations = await hubJson<{ results?: { toObjectId: number | string }[] }>(
      token,
      `/crm/v4/objects/emails/${encodeURIComponent(id)}/associations/${plural}?limit=20`,
      {},
      fetchImpl,
    ).catch(() => ({ results: [] }));
    for (const row of associations.results ?? []) {
      const related = await associatedEmailIds(token, plural, String(row.toObjectId), fetchImpl).catch(
        () => [] as string[],
      );
      for (const relatedId of related) ids.add(relatedId);
    }
  }
  return batchReadEmails(token, [...ids], fetchImpl);
}

/**
 * Read-only email history for one contact, resolved by exact email.
 * Needs the sales-email-read scope on the private app; without it bodies
 * come back redacted (flagged per email) rather than failing.
 */
export async function hubspotEmailHistoryWithToken(
  email: string,
  token: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<CrmEmail[]> {
  const target = email.trim().toLowerCase();
  if (!target) return [];
  const found = await hubJson<{ results?: SearchHit[] }>(
    token,
    "/crm/v3/objects/contacts/search",
    {
      method: "POST",
      body: JSON.stringify({
        filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: target }] }],
        properties: ["email"],
        limit: 1,
      }),
    },
    fetchImpl,
  );
  const contactId = found.results?.[0]?.id;
  if (!contactId) return [];
  return hubspotRecordEmailsWithToken("contact", contactId, token, fetchImpl);
}
