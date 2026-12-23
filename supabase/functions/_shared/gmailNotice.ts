import type { FetchLike } from "./google.ts";
import { otpCodeInNotice, otpCopiedBody } from "./otpNotice.ts";

export type MailNotice = { sender: string; subject: string; threadId: string; snippet: string };

export type GoogleOauth = { clientId: string; clientSecret: string };

/** Display name from a From header, then the address. */
export function senderName(fromHeader: string): string {
  const trimmed = fromHeader.trim();
  const start = trimmed.indexOf("<");
  const end = trimmed.indexOf(">");
  if (start > 0) {
    let name = trimmed.slice(0, start).trim();
    if (name.startsWith('"') && name.endsWith('"') && name.length >= 2) name = name.slice(1, -1).trim();
    if (name) return name;
  }
  if (start >= 0 && end > start) return trimmed.slice(start + 1, end).trim();
  return trimmed;
}

export function mailAlert(sender: string, subject: string, threadId: string, snippet = ""): Record<string, unknown> {
  const code = otpCodeInNotice(subject, snippet);
  return {
    aps: {
      alert: { title: sender, body: code ? otpCopiedBody(code) : subject || "New message" },
      sound: "default",
    },
    threadId,
    ...(code ? { otp: code } : {}),
  };
}

const SKIP_LABELS = new Set(["SENT", "DRAFT", "SPAM", "TRASH"]);

function skippedLabel(labels: readonly string[] | undefined, skip: ReadonlySet<string>): boolean {
  return (labels ?? []).some((label) => SKIP_LABELS.has(label) || skip.has(label));
}

export async function refreshGoogleAccess(fetch: FetchLike, oauth: GoogleOauth, refreshToken: string): Promise<string> {
  const body = new URLSearchParams({
    client_id: oauth.clientId,
    client_secret: oauth.clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!response.ok) throw new Error(`google refresh failed (${response.status})`);
  const json = (await response.json()) as { access_token?: unknown };
  if (typeof json.access_token !== "string" || !json.access_token) throw new Error("google refresh missing token");
  return json.access_token;
}

function headerValue(headers: Array<{ name?: string; value?: string }>, name: string): string {
  const found = headers.find((header) => header.name?.toLowerCase() === name.toLowerCase());
  return typeof found?.value === "string" ? found.value : "";
}

/**
 * The newest message added since `startHistoryId`. Label-only changes return null so a
 * read or archive does not become a banner.
 */
export async function newestMailNotice(
  fetch: FetchLike,
  accessToken: string,
  startHistoryId: string,
  skipLabels: readonly string[] = [],
): Promise<MailNotice | null> {
  const skip = new Set(skipLabels);
  const auth = { authorization: `Bearer ${accessToken}` };
  const historyURL =
    "https://gmail.googleapis.com/gmail/v1/users/me/history?startHistoryId=" +
    encodeURIComponent(startHistoryId) +
    "&historyTypes=messageAdded&maxResults=20";
  const history = await fetch(historyURL, { headers: auth });
  if (history.status === 404) throw new Error("gmail history expired (404)");
  if (!history.ok) throw new Error(`gmail history failed (${history.status})`);
  const listed = (await history.json()) as {
    history?: Array<{ messagesAdded?: Array<{ message?: { id?: string; labelIds?: string[] } }> }>;
  };
  let messageId = "";
  for (const record of listed.history ?? []) {
    for (const added of record.messagesAdded ?? []) {
      const id = added.message?.id;
      const labels = added.message?.labelIds ?? [];
      if (typeof id !== "string" || skippedLabel(labels, skip)) continue;
      messageId = id;
    }
  }
  if (!messageId) return null;
  const message = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
    { headers: auth },
  );
  if (!message.ok) throw new Error(`gmail message failed (${message.status})`);
  const body = (await message.json()) as {
    threadId?: string;
    snippet?: string;
    payload?: { headers?: Array<{ name?: string; value?: string }> };
    labelIds?: string[];
  };
  if (skippedLabel(body.labelIds, skip)) return null;
  const threadId = typeof body.threadId === "string" ? body.threadId.trim() : "";
  if (!threadId) return null;
  const headers = body.payload?.headers ?? [];
  const from = headerValue(headers, "From");
  if (!from) return null;
  const snippet = typeof body.snippet === "string" ? body.snippet.replace(/\s+/g, " ").trim() : "";
  return { sender: senderName(from), subject: headerValue(headers, "Subject") || "New message", threadId, snippet };
}

/**
 * Newest inbox message, used when history.list 404s and the gap cannot be replayed.
 * Throws when the list or a message read fails, so the caller can keep the old cursor.
 */
export async function newestInboxNotice(
  fetch: FetchLike,
  accessToken: string,
  skipLabels: readonly string[] = [],
): Promise<MailNotice | null> {
  const skip = new Set(skipLabels);
  const auth = { authorization: `Bearer ${accessToken}` };
  const list = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=INBOX&maxResults=8",
    { headers: auth },
  );
  if (!list.ok) throw new Error(`gmail inbox list failed (${list.status})`);
  const listed = (await list.json()) as { messages?: Array<{ id?: string }> };
  for (const item of listed.messages ?? []) {
    const id = item.id;
    if (typeof id !== "string" || !id) continue;
    const message = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
      { headers: auth },
    );
    if (!message.ok) throw new Error(`gmail message failed (${message.status})`);
    const body = (await message.json()) as {
      threadId?: string;
      snippet?: string;
      payload?: { headers?: Array<{ name?: string; value?: string }> };
      labelIds?: string[];
    };
    if (skippedLabel(body.labelIds, skip)) continue;
    const threadId = typeof body.threadId === "string" ? body.threadId.trim() : "";
    if (!threadId) continue;
    const headers = body.payload?.headers ?? [];
    const from = headerValue(headers, "From");
    if (!from) continue;
    const snippet = typeof body.snippet === "string" ? body.snippet.replace(/\s+/g, " ").trim() : "";
    return { sender: senderName(from), subject: headerValue(headers, "Subject") || "New message", threadId, snippet };
  }
  return null;
}
