/** Gmail can stamp a send a little before the local clock. Keep the old merge slack. */
export const PENDING_SEND_SLACK_MS = 120_000;

export type PendingSendMessage = {
  id: string;
  from: string;
  sentAt: string;
  body?: string;
  htmlBody?: string;
  rfcInReplyTo?: string;
  fromSelf?: boolean;
  gmailMessageID?: string;
  isDraft?: boolean;
};

export function selfEmailSet(
  accountEmail?: string | null,
  selfEmails?: Iterable<string> | null,
): Set<string> {
  const set = new Set<string>();
  for (const email of [accountEmail, ...(selfEmails ?? [])]) {
    const key = email?.trim().toLowerCase();
    if (key) set.add(key);
  }
  return set;
}

export function isSelfSender(message: Pick<PendingSendMessage, "from" | "fromSelf">, self: Set<string>): boolean {
  if (message.fromSelf) return true;
  return self.has(message.from.trim().toLowerCase());
}

export function isOptimisticSend(message: PendingSendMessage): boolean {
  return !message.gmailMessageID && !message.isDraft;
}

export function isGmailSendCover(message: PendingSendMessage): boolean {
  return Boolean(message.gmailMessageID) && !message.isDraft;
}

function decodeBasicEntities(text: string): string {
  return text
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'");
}

/** Plain text used to compare a local optimistic body with Gmail's snippet or full copy. */
export function pendingSendFingerprint(message: Pick<PendingSendMessage, "body" | "htmlBody">): string {
  const raw = (message.body && message.body.trim() ? message.body : message.htmlBody) ?? "";
  const stripped = decodeBasicEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[.…]+$/u, "")
    .trim();
  return stripped.slice(0, 280);
}

function normalizeRfcID(value: string | undefined): string {
  return (value ?? "").trim().replace(/^<|>$/g, "").toLowerCase();
}

function tokens(text: string): Set<string> {
  return new Set(text.split(" ").filter((token) => token.length > 1));
}

function tokenOverlap(a: string, b: string): number {
  const left = tokens(a);
  const right = tokens(b);
  if (left.size === 0 || right.size === 0) return 0;
  let hit = 0;
  for (const token of left) if (right.has(token)) hit += 1;
  return hit / Math.min(left.size, right.size);
}

function looksTruncated(text: string): boolean {
  return text.length >= 80;
}

/**
 * True when the two bodies can be the same send. Empty text cannot disprove a match.
 * A short complete reply must not cover a longer nearby reply that only shares a prefix.
 */
export function pendingSendBodiesMatch(
  local: Pick<PendingSendMessage, "body" | "htmlBody">,
  gmail: Pick<PendingSendMessage, "body" | "htmlBody">,
): boolean {
  const a = pendingSendFingerprint(local);
  const b = pendingSendFingerprint(gmail);
  if (!a || !b) return true;
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (longer.startsWith(shorter) || longer.includes(shorter)) {
    const ratio = shorter.length / longer.length;
    if (looksTruncated(shorter) || ratio >= 0.8) return true;
  }
  return tokenOverlap(a, b) >= 0.6;
}

function inReplyToCompatible(local: PendingSendMessage, gmail: PendingSendMessage): boolean {
  const left = normalizeRfcID(local.rfcInReplyTo);
  const right = normalizeRfcID(gmail.rfcInReplyTo);
  if (!left || !right) return true;
  return left === right;
}

function timeCompatible(local: PendingSendMessage, gmail: PendingSendMessage): boolean {
  const at = Date.parse(local.sentAt);
  const sent = Date.parse(gmail.sentAt);
  return Number.isFinite(at) && Number.isFinite(sent) && sent >= at - PENDING_SEND_SLACK_MS;
}

function matchScore(local: PendingSendMessage, gmail: PendingSendMessage): number {
  const a = pendingSendFingerprint(local);
  const b = pendingSendFingerprint(gmail);
  let score = 0;
  if (a && b && a === b) score += 8;
  else if (pendingSendBodiesMatch(local, gmail)) score += 4;
  const left = normalizeRfcID(local.rfcInReplyTo);
  const right = normalizeRfcID(gmail.rfcInReplyTo);
  if (left && right && left === right) score += 2;
  const delta = Math.abs(Date.parse(gmail.sentAt) - Date.parse(local.sentAt));
  if (Number.isFinite(delta)) score += Math.max(0, 1 - delta / 600_000);
  return score;
}

export function gmailCoversPendingSend(
  local: PendingSendMessage,
  gmail: PendingSendMessage,
  self: Set<string>,
): boolean {
  if (!isOptimisticSend(local) || !isGmailSendCover(gmail)) return false;
  if (!isSelfSender(gmail, self) && gmail.from.trim().toLowerCase() !== local.from.trim().toLowerCase()) {
    return false;
  }
  if (!timeCompatible(local, gmail)) return false;
  if (!inReplyToCompatible(local, gmail)) return false;
  return pendingSendBodiesMatch(local, gmail);
}

/**
 * Match each Gmail copy to at most one local optimistic send.
 * Locals are consumed in send order so two quick replies stay two messages.
 */
export function matchPendingSendsToGmail<T extends PendingSendMessage>(
  locals: readonly T[],
  incoming: readonly T[],
  selfEmails: Iterable<string>,
): Map<string, T> {
  const self = selfEmails instanceof Set ? selfEmails : selfEmailSet(null, selfEmails);
  const covers = incoming.filter((message) => isGmailSendCover(message));
  const used = new Set<string>();
  const matched = new Map<string, T>();
  const ordered = [...locals].filter(isOptimisticSend).sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt));
  for (const local of ordered) {
    let best: T | undefined;
    let bestScore = -1;
    for (const cover of covers) {
      if (used.has(cover.id) || !gmailCoversPendingSend(local, cover, self)) continue;
      const score = matchScore(local, cover);
      if (score > bestScore) {
        best = cover;
        bestScore = score;
      }
    }
    if (!best) continue;
    used.add(best.id);
    matched.set(local.id, best);
  }
  return matched;
}

/** Local optimistic sends that Gmail has not copied yet. */
export function pendingSendsUncovered<T extends PendingSendMessage>(
  existing: readonly T[] | undefined,
  incoming: readonly T[],
  selfEmails: Iterable<string>,
): T[] {
  if (!existing?.length) return [];
  const incomingIds = new Set(incoming.map((message) => message.id));
  const locals = existing.filter(
    (message) => isOptimisticSend(message) && !incomingIds.has(message.id),
  );
  const matched = matchPendingSendsToGmail(locals, incoming, selfEmails);
  return locals.filter((message) => !matched.has(message.id));
}
