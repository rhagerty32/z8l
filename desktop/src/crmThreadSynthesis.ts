import { crmAttachmentToAttachment, visibleCrmAttachments } from "./crmAttachments.ts";
import type { CrmEmail } from "./desktopApi.ts";
import { peelEmail, type PeeledEmail } from "./emailPeel.ts";
import { extractAddress, type CrmEmailThread } from "./hubspotThreads.ts";
import type { Message } from "./types.ts";

/**
 * Turn flat CRM engagements into the same Message shape Gmail sync produces,
 * so the HubSpot page can render them through z8l's normal thread timeline
 * (date separators, grouped sender runs, digests, branch clusters) instead
 * of a CRM-only card list.
 *
 * The peel is the same one Gmail bubbles use: quoted history and the
 * signature come off the visible body. Quoted history that merely repeats
 * messages already synthesized earlier in the thread is dropped entirely —
 * in a real thread it is already on screen above — while a quote of mail
 * that is not in the thread (forwarded in, or older than HubSpot kept)
 * survives as `quotedBody` for the collapsed Quoted chip.
 */

export type SynthesizedCrmMessage = {
  crm: CrmEmail;
  message: Message;
  peeled: PeeledEmail;
  /** Quoted history was present but duplicates earlier thread messages. */
  quoteDeduped: boolean;
};

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^a-z0-9@.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function substantiveLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => normalizeForMatch(line.replace(/^>+\s?/, "")))
    .filter((line) => line.length >= 24 && !/^(on .+ wrote|from|sent|date|to|cc|subject) /.test(line));
}

/**
 * True when the quoted block is (mostly) mail already in the thread.
 * A quote counts as a duplicate when its normalized text appears in the
 * earlier visible bodies, or when at least 70% of its substantive lines do.
 * Short quotes need an exact containment hit so a one-line "thanks!" that
 * happens to repeat is not silently eaten.
 */
export function quoteDuplicatesThread(quoted: string, earlierVisible: string[]): boolean {
  const quote = normalizeForMatch(quoted);
  if (quote.length < 40 || !earlierVisible.length) return false;
  const earlier = earlierVisible.map(normalizeForMatch).filter(Boolean);
  if (!earlier.length) return false;
  const joined = earlier.join("\n");
  if (joined.includes(quote)) return true;
  // The quote may carry the attribution/signature around a body that is in
  // the thread; containment the other way catches that.
  if (earlier.some((body) => body.length >= 24 && quote.includes(body))) return true;
  const lines = substantiveLines(quoted);
  if (lines.length < 2) return false;
  const hits = lines.filter((line) => joined.includes(line)).length;
  return hits / lines.length >= 0.7;
}

function addresses(values: string[]): string[] {
  const out = new Set<string>();
  for (const value of values) {
    const address = extractAddress(value);
    if (address) out.add(address);
  }
  return [...out];
}

export function synthesizeCrmThread(thread: CrmEmailThread): SynthesizedCrmMessage[] {
  const earlierVisible: string[] = [];
  return thread.messages.map((crm) => {
    const from = extractAddress(crm.from) || crm.from.trim().toLowerCase();
    const source = crm.html.trim() ? crm.html : crm.text;
    const peeled = crm.redacted
      ? { visibleHtml: "", quotedHtml: "", visibleText: "", quotedText: "", signature: "" }
      : peelEmail(source, { senderName: crm.fromName, senderEmail: from });
    const quoteDeduped = quoteDuplicatesThread(peeled.quotedText, earlierVisible);
    const toEmails = addresses(crm.to);
    const ccEmails = addresses(crm.cc).filter((email) => !toEmails.includes(email));
    const message: Message = {
      id: `crm:${crm.source}:${crm.id}`,
      conversationID: `crm:${thread.id}`,
      from,
      fromName: crm.fromName,
      sentAt: new Date(crm.timestamp || 0).toISOString(),
      body: peeled.visibleText,
      htmlBody: peeled.visibleHtml || undefined,
      quotedBody: quoteDeduped ? undefined : peeled.quotedText || undefined,
      signatureBody: peeled.signature || undefined,
      recipientEmails: [...toEmails, ...ccEmails],
      toEmails,
      ccEmails,
      attachments: visibleCrmAttachments(crm, peeled.signature).map(crmAttachmentToAttachment),
      rfcMessageID: crm.messageId,
      rfcInReplyTo: crm.inReplyTo,
    };
    if (peeled.visibleText.trim()) earlierVisible.push(peeled.visibleText);
    return { crm, message, peeled, quoteDeduped };
  });
}
