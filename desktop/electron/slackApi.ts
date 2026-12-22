import { slackTokenStore } from "./slackToken.js";
import { timedFetch, UPLOAD_FETCH_TIMEOUT_MS } from "./fetchTimeout.js";
import { slackOAuthConfigured } from "./slackOAuth.js";

export type SlackConversation = {
  id: string;
  kind: "channel" | "dm" | "group";
  name: string;
  subtitle: string;
  isPrivate: boolean;
};

export type SlackEmailMessage = {
  from: string;
  sentAt: string;
  body: string;
};

export type SlackAttachmentPayload = {
  filename: string;
  mimeType?: string;
  data: string;
};

export type SlackSendPayload = {
  channelId: string;
  userMessage?: string;
  includeAttachments: boolean;
  subject: string;
  from: string;
  to: string[];
  messages: SlackEmailMessage[];
  attachments: SlackAttachmentPayload[];
};

export type SlackStatus = {
  configured: boolean;
  oauthConfigured: boolean;
  teamName?: string;
  userName?: string;
};

class SlackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SlackError";
  }
}

type SlackApiResponse<T> = T & { ok: boolean; error?: string };

async function slackFetch<T>(
  method: string,
  params: Record<string, string | number | undefined> = {},
  init: RequestInit = {},
): Promise<T> {
  const token = slackTokenStore.load()?.accessToken;
  if (!token) throw new SlackError("Connect Slack in Settings → Plugins.");

  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    body.set(key, String(value));
  }

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (!headers.has("Content-Type") && body.toString()) {
    headers.set("Content-Type", "application/x-www-form-urlencoded");
  }

  const response = await timedFetch(`https://slack.com/api/${method}`, {
    method: init.method ?? "POST",
    headers,
    body: body.toString() || init.body,
    ...init,
  });
  const payload = (await response.json()) as SlackApiResponse<T>;
  if (!payload.ok) {
    throw new SlackError(payload.error ?? `Slack ${method} failed.`);
  }
  return payload;
}

export function slackConfigured(): boolean {
  return slackTokenStore.configured();
}

export function slackStatus(oauthConfigured: boolean): SlackStatus {
  const session = slackTokenStore.load();
  return {
    configured: Boolean(session),
    oauthConfigured,
    teamName: session?.teamName || undefined,
    userName: session?.userName || undefined,
  };
}

export function disconnectSlack(): SlackStatus {
  slackTokenStore.clear();
  return slackStatus(slackOAuthConfigured());
}

export async function listSlackConversations(query = ""): Promise<SlackConversation[]> {
  const payload = await slackFetch<{
    channels: Array<{
      id: string;
      name?: string;
      is_private?: boolean;
      is_im?: boolean;
      is_mpim?: boolean;
      user?: string;
    }>;
  }>("users.conversations", {
    types: "public_channel,private_channel,mpim,im",
    exclude_archived: "true",
    limit: 50,
  });

  const userIds = new Set<string>();
  for (const channel of payload.channels ?? []) {
    if (channel.is_im && channel.user) userIds.add(channel.user);
  }
  const userNames = await resolveUserNames([...userIds]);

  const q = query.trim().toLowerCase();
  const rows: SlackConversation[] = [];
  for (const channel of payload.channels ?? []) {
    const isDm = Boolean(channel.is_im);
    const isGroup = Boolean(channel.is_mpim);
    const kind: SlackConversation["kind"] = isDm ? "dm" : isGroup ? "group" : "channel";
    let name: string;
    let subtitle: string;
    if (isDm) {
      const profile = channel.user ? userNames.get(channel.user) : null;
      name = profile?.name ?? "Direct message";
      subtitle = profile?.handle ? `@${profile.handle}` : "Direct message";
    } else if (isGroup) {
      name = channel.name ?? "Group message";
      subtitle = "Group direct message";
    } else {
      name = `#${channel.name ?? channel.id}`;
      subtitle = channel.is_private ? "Private channel" : "Channel";
    }
    if (q && !slackQueryHits(name, subtitle, q)) continue;
    rows.push({
      id: channel.id,
      kind,
      name,
      subtitle,
      isPrivate: Boolean(channel.is_private),
    });
  }
  if (q) {
    rows.sort((a, b) => slackMatchRank(a.name, a.subtitle, q) - slackMatchRank(b.name, b.subtitle, q));
  }
  return rows.slice(0, 20);
}

/** Exact name, then exact handle, then a name that starts with the query, then a slug that merely contains it. */
export function slackMatchRank(name: string, subtitle: string, query: string): number {
  const q = query.trim().toLowerCase().replace(/^[@#]/, "");
  if (!q) return 0;
  const nameKey = name.trim().toLowerCase().replace(/^[@#]/, "");
  const handle = subtitle.trim().toLowerCase().replace(/^@/, "");
  if (nameKey === q) return 0;
  if (handle === q) return 1;
  if (nameKey.startsWith(q)) return 2;
  if (handle.startsWith(q)) return 3;
  const tokens = nameKey.split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.some((token) => token === q)) return 4;
  if (tokens.some((token) => token.startsWith(q))) return 5;
  if (nameKey.includes(q) || handle.includes(q)) return 6;
  return 7;
}

function slackQueryHits(name: string, subtitle: string, query: string): boolean {
  return slackMatchRank(name, subtitle, query) < 7 || subtitle.toLowerCase().includes(query.trim().toLowerCase());
}

async function resolveUserNames(
  userIds: string[],
): Promise<Map<string, { name: string; handle: string }>> {
  const map = new Map<string, { name: string; handle: string }>();
  await Promise.all(
    userIds.map(async (userId) => {
      try {
        const info = await slackFetch<{
          user?: { real_name?: string; name?: string; profile?: { display_name?: string } };
        }>("users.info", { user: userId });
        const profile = info.user;
        const handle = profile?.name ?? userId;
        const name =
          profile?.profile?.display_name?.trim() ||
          profile?.real_name?.trim() ||
          profile?.name ||
          userId;
        map.set(userId, { name, handle });
      } catch {
        map.set(userId, { name: userId, handle: userId });
      }
    }),
  );
  return map;
}

function stripHtml(text: string): string {
  return text
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function excerpt(text: string, max = 1200): string {
  const plain = stripHtml(text);
  if (plain.length <= max) return plain;
  return `${plain.slice(0, max - 1)}…`;
}

function formatEmailSummary(payload: SlackSendPayload): string {
  const lines: string[] = [];
  if (payload.userMessage?.trim()) {
    lines.push(payload.userMessage.trim(), "");
  }
  lines.push(`*${payload.subject || "(no subject)"}*`);
  lines.push(`From: ${payload.from}`);
  if (payload.to.length) lines.push(`To: ${payload.to.join(", ")}`);
  lines.push("");

  if (payload.messages.length <= 1) {
    const body = payload.messages[0]?.body ?? "";
    if (body) lines.push(excerpt(body));
  } else {
    lines.push(`_${payload.messages.length} messages in thread_`, "");
    for (const message of payload.messages.slice(-4)) {
      lines.push(`• *${message.from}* — ${excerpt(message.body, 400)}`);
    }
  }
  return lines.join("\n");
}

async function uploadFile(args: {
  channelId: string;
  filename: string;
  mimeType: string;
  bytes: Buffer;
  initialComment?: string;
}): Promise<void> {
  const token = slackTokenStore.load()?.accessToken;
  if (!token) throw new SlackError("Connect Slack in Settings → Plugins.");

  const urlPayload = await slackFetch<{
    upload_url: string;
    file_id: string;
  }>("files.getUploadURLExternal", {
    filename: args.filename,
    length: args.bytes.length,
  });

  const upload = await timedFetch(
    urlPayload.upload_url,
    {
      method: "POST",
      headers: { "Content-Type": args.mimeType || "application/octet-stream" },
      body: new Uint8Array(args.bytes),
    },
    UPLOAD_FETCH_TIMEOUT_MS,
  );
  if (!upload.ok) {
    throw new SlackError(`Slack file upload failed (${upload.status}).`);
  }

  const completeBody = new URLSearchParams();
  completeBody.set(
    "files",
    JSON.stringify([{ id: urlPayload.file_id, title: args.filename }]),
  );
  completeBody.set("channel_id", args.channelId);
  if (args.initialComment) completeBody.set("initial_comment", args.initialComment);

  const complete = await timedFetch("https://slack.com/api/files.completeUploadExternal", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: completeBody,
  });
  const result = (await complete.json()) as SlackApiResponse<unknown>;
  if (!result.ok) {
    throw new SlackError(result.error ?? "Slack could not finish uploading the file.");
  }
}

function decodeDataURL(data: string): { bytes: Buffer; mimeType: string } {
  const match = /^data:([^;]+);base64,(.+)$/s.exec(data);
  if (match) {
    return { mimeType: match[1]!, bytes: Buffer.from(match[2]!, "base64") };
  }
  return { mimeType: "application/octet-stream", bytes: Buffer.from(data, "base64") };
}

export async function sendEmailToSlack(payload: SlackSendPayload): Promise<void> {
  const text = formatEmailSummary(payload);
  await slackFetch("chat.postMessage", {
    channel: payload.channelId,
    text,
    unfurl_links: "false",
    unfurl_media: "false",
  });

  if (!payload.includeAttachments || payload.attachments.length === 0) return;

  for (const file of payload.attachments) {
    const { bytes, mimeType } = decodeDataURL(file.data);
    if (!bytes.length) continue;
    await uploadFile({
      channelId: payload.channelId,
      filename: file.filename,
      mimeType: file.mimeType || mimeType,
      bytes,
    });
  }
}
