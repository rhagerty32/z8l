import { queuedGoHighLevelFetch } from "./crmQuota.js";
import type { GoHighLevelCredentials } from "./gohighlevelToken.js";
import {
  capBody,
  finishCrmHistory,
  htmlToText,
  parseTimestamp,
  splitAddresses,
  type CrmEmail,
} from "./crmHistory.js";

export type { CrmEmail };

export type { GoHighLevelCredentials };

export type GoHighLevelContact = {
  id: string;
  name: string;
  email: string;
  phone: string;
  companyName: string;
  tags: string[];
  assignedTo: string;
};

export type GoHighLevelWorkflow = {
  id: string;
  name: string;
  status: string;
};

export type GoHighLevelUpsertInput = {
  email: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  phone?: string;
  companyName?: string;
  tags?: string[];
};

export type GoHighLevelTaskInput = {
  contactId: string;
  title: string;
  body?: string;
  dueDate?: string;
};

const BASE = "https://services.leadconnectorhq.com";
const VERSION = "2021-07-28";

class GoHighLevelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoHighLevelError";
  }
}

type FetchImpl = (input: string | URL, init?: RequestInit) => Promise<Response>;

const defaultFetch: FetchImpl = (input, init) => queuedGoHighLevelFetch(input, init);

async function loadStoredCredentials(): Promise<GoHighLevelCredentials | null> {
  const { gohighlevelTokenStore } = await import("./gohighlevelToken.js");
  return gohighlevelTokenStore.load();
}

async function credentials(override?: GoHighLevelCredentials): Promise<GoHighLevelCredentials> {
  const creds = override ?? (await loadStoredCredentials());
  if (!creds?.token || !creds?.locationId) {
    throw new GoHighLevelError("Add a GoHighLevel Private Integration Token and Location ID in Settings → Plugins → GoHighLevel.");
  }
  return creds;
}

async function ghlJson<T>(
  path: string,
  init: RequestInit = {},
  fetchImpl: FetchImpl = defaultFetch,
  override?: GoHighLevelCredentials,
  version: string = VERSION,
): Promise<T> {
  const creds = await credentials(override);
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${creds.token}`);
  headers.set("Version", version);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetchImpl(`${BASE}${path}`, { ...init, headers });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let message = "";
    try {
      const parsed = JSON.parse(body) as { message?: string | string[] };
      message = Array.isArray(parsed.message) ? parsed.message.join(" ") : (parsed.message ?? "");
    } catch {
      /* keep raw body */
    }
    if (res.status === 401 || res.status === 403) {
      throw new GoHighLevelError(
        message ||
          "GoHighLevel rejected the token. Check it was created inside this sub-account with contacts and workflows scopes, or rotate it in Settings → Private Integrations.",
      );
    }
    throw new GoHighLevelError(message || body.trim() || `GoHighLevel request failed (${res.status}).`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

type RawContact = {
  id?: string;
  contactName?: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  email?: string;
  phone?: string;
  companyName?: string;
  tags?: string[];
  assignedTo?: string;
};

function asContact(raw: RawContact): GoHighLevelContact {
  const name =
    raw.contactName?.trim() ||
    raw.name?.trim() ||
    `${raw.firstName ?? ""} ${raw.lastName ?? ""}`.trim() ||
    raw.email ||
    raw.id ||
    "";
  return {
    id: String(raw.id ?? ""),
    name,
    email: raw.email ?? "",
    phone: raw.phone ?? "",
    companyName: raw.companyName ?? "",
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    assignedTo: raw.assignedTo ?? "",
  };
}

export async function gohighlevelConfigured(): Promise<boolean> {
  const creds = await loadStoredCredentials();
  return Boolean(creds?.token && creds?.locationId);
}

export async function gohighlevelStatus(): Promise<{ configured: boolean; locationId: string }> {
  const creds = await loadStoredCredentials();
  return { configured: Boolean(creds?.token && creds?.locationId), locationId: creds?.locationId ?? "" };
}

/** Verify token + location by listing one contact, then persist. Restores previous creds on failure. */
export async function verifyAndSaveGoHighLevel(
  token: string,
  locationId: string,
  fetchImpl: FetchImpl = defaultFetch,
): Promise<{ configured: boolean; locationId: string }> {
  const next = { token: token.trim(), locationId: locationId.trim() };
  if (!next.token || !next.locationId) {
    throw new GoHighLevelError("Paste both the Private Integration Token and the Location ID.");
  }
  await ghlJson(
    "/contacts/search",
    {
      method: "POST",
      body: JSON.stringify({ locationId: next.locationId, page: 1, pageLimit: 1 }),
    },
    fetchImpl,
    next,
  );
  const { gohighlevelTokenStore } = await import("./gohighlevelToken.js");
  gohighlevelTokenStore.save(next);
  return { configured: true, locationId: next.locationId };
}

/** Apply a synced location ID without re-verifying. Empty values are ignored. */
export async function applyGoHighLevelLocationId(
  locationId: string,
): Promise<{ configured: boolean; locationId: string }> {
  const next = locationId.trim();
  const { gohighlevelTokenStore } = await import("./gohighlevelToken.js");
  if (!next) return gohighlevelStatus();
  const current = gohighlevelTokenStore.load();
  if (current?.locationId === next) return gohighlevelStatus();
  gohighlevelTokenStore.save(
    { token: current?.token ?? "", locationId: next },
    { notifySecret: Boolean(current?.token) },
  );
  return gohighlevelStatus();
}

export async function disconnectGoHighLevel(): Promise<{ configured: boolean; locationId: string }> {
  const { gohighlevelTokenStore } = await import("./gohighlevelToken.js");
  gohighlevelTokenStore.clear();
  return { configured: false, locationId: "" };
}

export async function searchGoHighLevelContacts(
  query: string,
  fetchImpl: FetchImpl = defaultFetch,
  override?: GoHighLevelCredentials,
): Promise<GoHighLevelContact[]> {
  const creds = await credentials(override);
  const q = query.trim();
  if (!q) return [];
  const payload = await ghlJson<{ contacts?: RawContact[] }>(
    "/contacts/search",
    {
      method: "POST",
      body: JSON.stringify({ locationId: creds.locationId, query: q, page: 1, pageLimit: 10 }),
    },
    fetchImpl,
    creds,
  );
  return (payload.contacts ?? []).map(asContact).filter((contact) => contact.id);
}

export async function lookupGoHighLevelContacts(
  emails: string[],
  fetchImpl: FetchImpl = defaultFetch,
  override?: GoHighLevelCredentials,
): Promise<GoHighLevelContact[]> {
  const unique = [...new Set(emails.map((email) => email.trim().toLowerCase()).filter(Boolean))].slice(0, 8);
  const found: GoHighLevelContact[] = [];
  for (const email of unique) {
    const matches = await searchGoHighLevelContacts(email, fetchImpl, override).catch(() => []);
    const exact = matches.find((contact) => contact.email.toLowerCase() === email);
    if (exact && !found.some((contact) => contact.id === exact.id)) found.push(exact);
  }
  return found;
}

export async function upsertGoHighLevelContact(
  input: GoHighLevelUpsertInput,
  fetchImpl: FetchImpl = defaultFetch,
  override?: GoHighLevelCredentials,
): Promise<GoHighLevelContact> {
  const creds = await credentials(override);
  const payload = await ghlJson<{ contact?: RawContact; new?: boolean }>(
    "/contacts/upsert",
    {
      method: "POST",
      body: JSON.stringify({
        locationId: creds.locationId,
        email: input.email.trim().toLowerCase(),
        ...(input.firstName ? { firstName: input.firstName } : {}),
        ...(input.lastName ? { lastName: input.lastName } : {}),
        ...(input.name ? { name: input.name } : {}),
        ...(input.phone ? { phone: input.phone } : {}),
        ...(input.companyName ? { companyName: input.companyName } : {}),
        ...(input.tags?.length ? { tags: input.tags } : {}),
      }),
    },
    fetchImpl,
    creds,
  );
  if (!payload.contact?.id) throw new GoHighLevelError("GoHighLevel did not return the contact.");
  return asContact(payload.contact);
}

export async function addGoHighLevelNote(
  contactId: string,
  body: string,
  fetchImpl: FetchImpl = defaultFetch,
  override?: GoHighLevelCredentials,
): Promise<void> {
  const creds = await credentials(override);
  await ghlJson(
    `/contacts/${encodeURIComponent(contactId)}/notes`,
    { method: "POST", body: JSON.stringify({ body }) },
    fetchImpl,
    creds,
  );
}

export async function addGoHighLevelTags(
  contactId: string,
  tags: string[],
  fetchImpl: FetchImpl = defaultFetch,
  override?: GoHighLevelCredentials,
): Promise<string[]> {
  const creds = await credentials(override);
  const clean = [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))];
  if (!clean.length) return [];
  const payload = await ghlJson<{ tags?: string[] }>(
    `/contacts/${encodeURIComponent(contactId)}/tags`,
    { method: "POST", body: JSON.stringify({ tags: clean }) },
    fetchImpl,
    creds,
  );
  return Array.isArray(payload.tags) ? payload.tags.map(String) : clean;
}

export async function createGoHighLevelTask(
  input: GoHighLevelTaskInput,
  fetchImpl: FetchImpl = defaultFetch,
  override?: GoHighLevelCredentials,
): Promise<{ id: string; title: string }> {
  const creds = await credentials(override);
  const payload = await ghlJson<{ task?: { id?: string; title?: string }; id?: string; title?: string }>(
    `/contacts/${encodeURIComponent(input.contactId)}/tasks`,
    {
      method: "POST",
      body: JSON.stringify({
        title: input.title,
        ...(input.body ? { body: input.body } : {}),
        dueDate: input.dueDate || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        completed: false,
      }),
    },
    fetchImpl,
    creds,
  );
  const task = payload.task ?? payload;
  return { id: String(task.id ?? ""), title: task.title ?? input.title };
}

export async function listGoHighLevelWorkflows(
  fetchImpl: FetchImpl = defaultFetch,
  override?: GoHighLevelCredentials,
): Promise<GoHighLevelWorkflow[]> {
  const creds = await credentials(override);
  const payload = await ghlJson<{ workflows?: { id?: string; name?: string; status?: string }[] }>(
    `/workflows/?locationId=${encodeURIComponent(creds.locationId)}`,
    {},
    fetchImpl,
    creds,
  );
  return (payload.workflows ?? [])
    .map((workflow) => ({
      id: String(workflow.id ?? ""),
      name: workflow.name ?? workflow.id ?? "",
      status: workflow.status ?? "",
    }))
    .filter((workflow) => workflow.id);
}

export async function enrollGoHighLevelWorkflow(
  contactId: string,
  workflowId: string,
  fetchImpl: FetchImpl = defaultFetch,
  override?: GoHighLevelCredentials,
): Promise<void> {
  const creds = await credentials(override);
  await ghlJson(
    `/contacts/${encodeURIComponent(contactId)}/workflow/${encodeURIComponent(workflowId)}`,
    { method: "POST", body: JSON.stringify({}) },
    fetchImpl,
    creds,
  );
}

export type GoHighLevelLogPayload = {
  subject: string;
  text: string;
  to: string[];
};

/** Log a sent email as a note on each matched recipient contact. Unmatched recipients are skipped. */
export async function logGoHighLevelEmail(
  payload: GoHighLevelLogPayload,
  fetchImpl: FetchImpl = defaultFetch,
  override?: GoHighLevelCredentials,
): Promise<number> {
  if (!override && !(await gohighlevelConfigured())) return 0;
  const contacts = await lookupGoHighLevelContacts(payload.to, fetchImpl, override);
  const body = [`Email sent from z8l`, payload.subject ? `Subject: ${payload.subject}` : "", "", payload.text]
    .join("\n")
    .trim();
  for (const contact of contacts) {
    await addGoHighLevelNote(contact.id, body, fetchImpl, override);
  }
  return contacts.length;
}

type RawConversation = { id?: string; contactId?: string; type?: string };

type RawMessage = {
  id?: string;
  type?: number | string;
  messageType?: string;
  direction?: string;
  dateAdded?: string;
  body?: string;
  subject?: string;
  emailMessageId?: string;
  meta?: { email?: { messageIds?: string[] } };
};

type RawEmail = {
  id?: string;
  subject?: string;
  body?: string;
  html?: string;
  direction?: string;
  from?: string;
  to?: string | string[];
  cc?: string | string[];
  dateAdded?: string;
  createdAt?: string;
  attachments?: unknown[];
};

/** Map a full GHL email payload (GET /conversations/messages/email/{id}). */
export function goHighLevelEmailFromRaw(raw: RawEmail, fallbackId: string): CrmEmail {
  const html = capBody(raw.html ?? (raw.body && /<[a-z][\s\S]*>/i.test(raw.body) ? raw.body : ""));
  let text = capBody(html && raw.body === html ? "" : (raw.body ?? ""));
  if (!text && html) text = capBody(htmlToText(html));
  const direction = (raw.direction ?? "").toLowerCase();
  return {
    source: "gohighlevel",
    id: String(raw.id ?? fallbackId),
    subject: raw.subject ?? "",
    text,
    html,
    direction: direction === "inbound" || direction === "outbound" ? direction : "",
    from: raw.from ?? "",
    to: splitAddresses(raw.to),
    cc: splitAddresses(raw.cc),
    timestamp: parseTimestamp(raw.dateAdded ?? raw.createdAt),
    redacted: !text && !html,
    attachmentCount: Array.isArray(raw.attachments) ? raw.attachments.length : 0,
  };
}

/**
 * Read-only email history for one contact, resolved by exact email.
 * Needs conversations.readonly + conversations/message.readonly on the
 * Private Integration. Only email inside GHL Conversations is visible;
 * mail z8l logged as notes does not appear here.
 */
export async function gohighlevelEmailHistory(
  email: string,
  fetchImpl: FetchImpl = defaultFetch,
  override?: GoHighLevelCredentials,
): Promise<CrmEmail[]> {
  const creds = await credentials(override);
  const contacts = await lookupGoHighLevelContacts([email], fetchImpl, creds);
  const contact = contacts[0];
  if (!contact) return [];
  const search = await ghlJson<{ conversations?: RawConversation[] }>(
    `/conversations/search?locationId=${encodeURIComponent(creds.locationId)}&contactId=${encodeURIComponent(contact.id)}`,
    {},
    fetchImpl,
    creds,
  );
  const conversationIds = (search.conversations ?? []).map((c) => c.id).filter(Boolean) as string[];
  const emails: CrmEmail[] = [];
  for (const conversationId of conversationIds.slice(0, 5)) {
    const payload = await ghlJson<{ messages?: { messages?: RawMessage[] } | RawMessage[] }>(
      `/conversations/${encodeURIComponent(conversationId)}/messages?type=TYPE_EMAIL&limit=100`,
      {},
      fetchImpl,
      creds,
    );
    const list = Array.isArray(payload.messages) ? payload.messages : (payload.messages?.messages ?? []);
    for (const message of list.slice(0, 50)) {
      const emailId = message.emailMessageId ?? message.meta?.email?.messageIds?.[0] ?? message.id;
      if (!emailId) continue;
      try {
        const full = await ghlJson<{ email?: RawEmail } & RawEmail>(
          `/conversations/messages/email/${encodeURIComponent(emailId)}`,
          {},
          fetchImpl,
          creds,
          "v3",
        );
        const mapped = goHighLevelEmailFromRaw(full.email ?? full, String(emailId));
        if (!mapped.timestamp) mapped.timestamp = parseTimestamp(message.dateAdded);
        if (!mapped.direction && message.direction) {
          const d = message.direction.toLowerCase();
          if (d === "inbound" || d === "outbound") mapped.direction = d;
        }
        emails.push(mapped);
      } catch {
        // One unreadable message should not sink the whole history; keep a
        // stub from the list payload so the gap is visible.
        emails.push({
          source: "gohighlevel",
          id: String(emailId),
          subject: message.subject ?? "",
          text: capBody(message.body ?? ""),
          html: "",
          direction: "",
          from: "",
          to: [],
          cc: [],
          timestamp: parseTimestamp(message.dateAdded),
          redacted: !message.body,
          attachmentCount: 0,
        });
      }
    }
  }
  return finishCrmHistory(emails);
}
