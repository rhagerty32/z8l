import type { Conversation, Message, Person } from "./types";

/** Print / .eml / PDF export for one thread, built from what's already loaded. */

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function headerValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

export function exportFilename(conversation: Conversation, ext: string): string {
  const base = (conversation.localTitle || conversation.subject || "thread")
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `${base || "thread"}.${ext}`;
}

/** One .eml per thread: newest message headers, full transcript as the body. */
export function buildThreadEml(
  conversation: Conversation,
  messages: Message[],
  people: Record<string, Person> = {},
): string {
  const visible = messages.filter((m) => !m.isDraft);
  const last = visible.at(-1);
  const lines: string[] = [
    `Subject: ${headerValue(conversation.subject || "(no subject)")}`,
    `Date: ${new Date(last?.sentAt ?? conversation.lastMessageAt).toUTCString()}`,
    `From: ${headerValue(last?.from ?? "")}`,
    `To: ${headerValue([...new Set(visible.flatMap((m) => m.recipientEmails))].join(", "))}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="utf-8"',
    "X-z8l-Export: thread",
    "",
  ];
  for (const message of visible) {
    const name = people[message.from.toLowerCase()]?.name;
    lines.push(
      `--- ${name ? `${name} <${message.from}>` : message.from} · ${new Date(message.sentAt).toLocaleString()} ---`,
      "",
      message.body.trim(),
      "",
    );
    if (message.attachments.length) {
      lines.push(`Attachments: ${message.attachments.map((f) => f.filename).join(", ")}`, "");
    }
  }
  return lines.join("\r\n");
}

/** Standalone HTML for print/PDF. Message HTML is not embedded; text only, escaped. */
export function buildThreadPrintHtml(
  conversation: Conversation,
  messages: Message[],
  people: Record<string, Person> = {},
): string {
  const visible = messages.filter((m) => !m.isDraft);
  const blocks = visible
    .map((message) => {
      const name = people[message.from.toLowerCase()]?.name;
      const who = name ? `${name} <${message.from}>` : message.from;
      const attachments = message.attachments.length
        ? `<p class="att">Attachments: ${escapeHtml(message.attachments.map((f) => f.filename).join(", "))}</p>`
        : "";
      return `<section><header><strong>${escapeHtml(who)}</strong><span>${escapeHtml(new Date(message.sentAt).toLocaleString())}</span></header><pre>${escapeHtml(message.body.trim())}</pre>${attachments}</section>`;
    })
    .join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(conversation.subject || "Thread")}</title>
<style>body{font:14px/1.55 -apple-system,system-ui,sans-serif;color:#111;margin:40px}h1{font-size:20px}section{border-top:1px solid #ddd;padding:16px 0}header{display:flex;justify-content:space-between;color:#444}pre{white-space:pre-wrap;font:inherit}.att{color:#555}</style>
</head><body><h1>${escapeHtml(conversation.subject || "(no subject)")}</h1>${blocks}</body></html>`;
}
