import { crmAttachmentCount } from "./crmAttachments.ts";
import type { CrmEmail } from "./desktopApi";
import { peelEmail } from "./emailPeel.ts";

/**
 * Consolidate flat CRM email engagements into actual threads.
 *
 * HubSpot stamps logged email with hs_email_thread_id — verified live, one
 * RFQ chain of 14 engagements shares a single thread id while same-subject
 * outreach to different recipients gets distinct ids — so that id is the
 * authoritative grouping when present. The same message is
 * often logged two or three times (BCC logging + mailbox sync + a teammate
 * forwarding it in). Rendering one card per engagement makes a single RFQ
 * chain look like a dozen unrelated emails, so the HubSpot Emails page
 * folds them first:
 *
 * 1. Dedupe exact copies — same Message-ID, or same normalized subject +
 *    sender + body with timestamps that match (BCC/sync copies land seconds
 *    to a couple of minutes apart). The richest copy wins (HTML body, more
 *    attachments, a Message-ID).
 * 2. Group by header links — Message-ID / In-Reply-To / References when
 *    HubSpot kept them.
 * 3. Group the rest by normalized subject (Re:/Fwd:/[tag] prefixes stripped)
 *    plus participant overlap. Overlap through a "hub" participant — someone
 *    on nearly every email in the set, usually Ryan himself — does not count
 *    on its own, so two different customers who both wrote "Pricing" stay in
 *    separate threads, while an RFQ chain whose CC list drifts still folds
 *    together through its shared non-hub participants. Generic subjects
 *    need stronger overlap than specific ones (a long subject or one with a
 *    reference number is specific). Subject-only links also require the
 *    chain to be reasonably continuous in time.
 */

export type CrmEmailThread = {
  /** Stable key for React/selection: root Message-ID, else subject + first id. */
  id: string;
  /** Display subject: earliest message's subject with reply prefixes stripped. */
  subject: string;
  /** Messages oldest first, newest last — same order as a z8l thread. */
  messages: CrmEmail[];
  /** Every distinct participant address, most frequent first. */
  participants: string[];
  latestAt: number;
  attachmentCount: number;
  /** Snippet of the newest message, for the collapsed thread row. */
  snippet: string;
  /** How many duplicate engagements were folded away into this thread. */
  duplicateCount: number;
};

const PREFIX_RE =
  /^\s*(?:\[[^\]]{1,40}\]\s*)*(?:(?:re|fwd?|aw|wg|sv|antw|rif|ynt|pd|odp)(?:\[\d+\])?\s*:\s*)+/i;

/** Subject with reply/forward prefixes and list tags stripped, for display. */
export function cleanSubject(subject: string): string {
  let out = (subject ?? "").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 8; i += 1) {
    const next = out.replace(PREFIX_RE, "").trim();
    if (next === out) break;
    out = next;
  }
  return out;
}

/** Comparison form of a subject: cleaned, lowercased, punctuation-light. */
export function normalizeSubject(subject: string): string {
  return cleanSubject(subject)
    .toLowerCase()
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[\s.!?…]+$/, "")
    .trim();
}

/** "Name <a@b.com>" / "a@b.com" → "a@b.com"; "" when there is no address. */
export function extractAddress(value: string): string {
  const raw = (value ?? "").trim().toLowerCase();
  const angled = raw.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (angled) return angled[1]!;
  const bare = raw.match(/[^\s<>,;]+@[^\s<>,;]+/);
  return bare ? bare[0].replace(/[.)]+$/, "") : "";
}

export function participantsOf(email: CrmEmail): string[] {
  const out = new Set<string>();
  for (const value of [email.from, ...email.to, ...email.cc]) {
    const address = extractAddress(value);
    if (address) out.add(address);
  }
  return [...out];
}

/** Message-ID comparison form: no angle brackets, lowercased. */
export function normalizeMessageId(value: string | undefined): string {
  return (value ?? "").trim().replace(/^<|>$/g, "").trim().toLowerCase();
}

function bodyFingerprint(email: CrmEmail): string {
  // Fingerprint the peeled visible body: BCC copies often drop the
  // signature (or quote) the sync copy kept, and that alone must not
  // stop the two copies folding into one message.
  const hints = { senderName: email.fromName, senderEmail: extractAddress(email.from) };
  const source = email.text.trim()
    ? peelEmail(email.text, hints).visibleText
    : peelEmail(email.html, hints).visibleText;
  const normalized = source.replace(/\s+/g, " ").trim().toLowerCase();
  if (!normalized) return "";
  // FNV-1a over the whole normalized body; length rides along so a hash
  // collision alone cannot merge two different messages.
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${normalized.length}:${(hash >>> 0).toString(36)}`;
}

function richness(email: CrmEmail): number {
  return (
    (email.html ? 4 : 0) +
    (email.text ? 2 : 0) +
    (normalizeMessageId(email.messageId) ? 1 : 0) +
    Math.min(crmAttachmentCount(email), 3) +
    Math.min(email.text.length, 10_000) / 100_000
  );
}

const DUPLICATE_WINDOW_MS = 120_000;

/**
 * Drop duplicate engagements of the same message. Two emails are the same
 * message when their Message-IDs match, or when subject + sender + body all
 * match and their timestamps are identical or within two minutes (BCC vs
 * sync copies). Body-less (redacted) copies need an exact timestamp and the
 * same recipient set, so two distinct redacted notes never merge.
 */
export function dedupeCrmEmails(emails: CrmEmail[]): {
  emails: CrmEmail[];
  duplicateIds: Set<string>;
} {
  const kept: CrmEmail[] = [];
  const duplicateIds = new Set<string>();
  const byMessageId = new Map<string, number>();
  const byContent = new Map<string, number[]>();

  const replaceIfRicher = (index: number, candidate: CrmEmail) => {
    const existing = kept[index]!;
    if (richness(candidate) > richness(existing)) {
      duplicateIds.add(existing.id);
      kept[index] = candidate;
    } else {
      duplicateIds.add(candidate.id);
    }
  };

  for (const email of emails) {
    const messageId = normalizeMessageId(email.messageId);
    if (messageId && byMessageId.has(messageId)) {
      replaceIfRicher(byMessageId.get(messageId)!, email);
      continue;
    }
    const fingerprint = bodyFingerprint(email);
    const contentKey = [
      normalizeSubject(email.subject),
      extractAddress(email.from),
      fingerprint || `redacted:${[...email.to].map(extractAddress).sort().join(",")}`,
    ].join("|");
    const candidates = byContent.get(contentKey) ?? [];
    const dupeIndex = candidates.find((index) => {
      const other = kept[index]!;
      if (!fingerprint) return other.timestamp === email.timestamp && email.timestamp !== 0;
      if (other.timestamp === email.timestamp) return true;
      if (!other.timestamp || !email.timestamp) return false;
      // Near-in-time copies only fold when the body is substantive: short
      // bodies ("Thanks!") repeat legitimately minutes apart.
      const bodyLength = Number(fingerprint.split(":")[0] ?? 0);
      return (
        bodyLength >= 40 &&
        Math.abs(other.timestamp - email.timestamp) <= DUPLICATE_WINDOW_MS
      );
    });
    if (dupeIndex !== undefined) {
      replaceIfRicher(dupeIndex, email);
      // A richer replacement may carry the Message-ID the first copy lacked.
      const keptId = normalizeMessageId(kept[dupeIndex]!.messageId);
      if (keptId && !byMessageId.has(keptId)) byMessageId.set(keptId, dupeIndex);
      continue;
    }
    const index = kept.length;
    kept.push(email);
    if (messageId) byMessageId.set(messageId, index);
    candidates.push(index);
    byContent.set(contentKey, candidates);
  }
  return { emails: kept, duplicateIds };
}

const GENERIC_SUBJECTS = new Set([
  "hello",
  "hi",
  "hey",
  "pricing",
  "quote",
  "question",
  "follow up",
  "follow-up",
  "checking in",
  "intro",
  "introduction",
  "meeting",
  "call",
  "update",
  "thanks",
  "thank you",
  "invoice",
  "contract",
  "proposal",
  "rfq",
  "rfp",
  "request for quote",
  "request for proposal",
]);

/** A subject specific enough that one shared participant links a chain. */
function isSpecificSubject(normalized: string): boolean {
  if (GENERIC_SUBJECTS.has(normalized)) return false;
  if (/\d{5,}/.test(normalized)) return true; // RFQ / ticket reference numbers
  return normalized.length >= 24 && normalized.split(" ").length >= 4;
}

const SUBJECT_CHAIN_GAP_MS = 365 * 86_400_000;

/** Fold flat CRM engagements into threads, newest thread first. */
export function groupCrmEmailThreads(input: CrmEmail[]): CrmEmailThread[] {
  const { emails, duplicateIds } = dedupeCrmEmails(input);
  const parent = emails.map((_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root]!;
    while (parent[i] !== root) {
      const next = parent[i]!;
      parent[i] = root;
      i = next;
    }
    return root;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  // 0. Provider thread id + reply-to-engagement links. HubSpot's
  // hs_email_thread_id is authoritative: headers on synced mail carry only
  // from/to/cc/bcc/sender (no In-Reply-To), and subject+participant
  // heuristics split a real chain when every participant is a "hub".
  const indexByThreadId = new Map<string, number>();
  const indexByEngagementId = new Map<string, number>();
  emails.forEach((email, i) => {
    if (email.id) indexByEngagementId.set(email.id, i);
    const threadId = email.threadId?.trim();
    if (!threadId) return;
    const first = indexByThreadId.get(threadId);
    if (first === undefined) indexByThreadId.set(threadId, i);
    else union(i, first);
  });
  emails.forEach((email, i) => {
    const parentId = email.inReplyToEngagementId?.trim();
    if (!parentId) return;
    const target = indexByEngagementId.get(parentId);
    if (target !== undefined && target !== i) union(i, target);
  });

  // 1. Header links: In-Reply-To / References → Message-ID.
  const indexByMessageId = new Map<string, number>();
  emails.forEach((email, i) => {
    const id = normalizeMessageId(email.messageId);
    if (id && !indexByMessageId.has(id)) indexByMessageId.set(id, i);
  });
  emails.forEach((email, i) => {
    const refs = [email.inReplyTo ?? "", ...(email.references ?? [])];
    for (const ref of refs) {
      const target = indexByMessageId.get(normalizeMessageId(ref));
      if (target !== undefined && target !== i) union(i, target);
    }
  });

  // Hub participants sit on nearly every email (usually the mailbox owner);
  // sharing only them is not evidence two emails belong to one thread.
  const participantCounts = new Map<string, number>();
  const participants = emails.map((email) => participantsOf(email));
  for (const list of participants) {
    for (const address of list) {
      participantCounts.set(address, (participantCounts.get(address) ?? 0) + 1);
    }
  }
  // Only in a larger set, and only for someone on nearly all of it: in a
  // four-message chain everyone recurs, and calling them hubs would leave
  // nothing to link the chain with.
  const hubThreshold = Math.ceil(emails.length * 0.8);
  const isHub = (address: string) =>
    emails.length >= 5 && (participantCounts.get(address) ?? 0) >= hubThreshold;

  // 2. Same normalized subject + participant overlap, chained in time order
  //    so a drifting CC list still connects end to end.
  const bySubject = new Map<string, number[]>();
  emails.forEach((email, i) => {
    const subject = normalizeSubject(email.subject);
    if (!subject) return;
    const list = bySubject.get(subject) ?? [];
    list.push(i);
    bySubject.set(subject, list);
  });
  for (const [subject, indexes] of bySubject) {
    if (indexes.length < 2) continue;
    const specific = isSpecificSubject(subject);
    const ordered = [...indexes].sort((a, b) => emails[a]!.timestamp - emails[b]!.timestamp);
    for (let a = 0; a < ordered.length; a += 1) {
      for (let b = a + 1; b < ordered.length; b += 1) {
        const i = ordered[a]!;
        const j = ordered[b]!;
        if (find(i) === find(j)) continue;
        // Distinct provider thread ids are distinct conversations, even
        // with identical subjects (same-template outreach). Subject
        // heuristics never override them.
        const threadI = emails[i]!.threadId?.trim();
        const threadJ = emails[j]!.threadId?.trim();
        if (threadI && threadJ && threadI !== threadJ) continue;
        const gap = Math.abs(emails[i]!.timestamp - emails[j]!.timestamp);
        if (emails[i]!.timestamp && emails[j]!.timestamp && gap > SUBJECT_CHAIN_GAP_MS) continue;
        const shared = participants[i]!.filter((address) => participants[j]!.includes(address));
        const sharedNonHub = shared.filter((address) => !isHub(address));
        const senderLinked =
          sharedNonHub.includes(extractAddress(emails[i]!.from)) ||
          sharedNonHub.includes(extractAddress(emails[j]!.from));
        const linked = specific
          ? sharedNonHub.length >= 1 || shared.length >= 2
          : sharedNonHub.length >= 2 || (sharedNonHub.length >= 1 && senderLinked && shared.length >= 2);
        if (linked) union(i, j);
      }
    }
  }

  const groups = new Map<number, CrmEmail[]>();
  emails.forEach((email, i) => {
    const root = find(i);
    const list = groups.get(root) ?? [];
    list.push(email);
    groups.set(root, list);
  });

  // Attribute folded duplicates to the thread that kept their copy. A
  // duplicate shares its kept copy's Message-ID or content key, so match on
  // normalized subject + sender as a best-effort home.
  const threads: CrmEmailThread[] = [...groups.values()].map((messages) => {
    const ordered = [...messages].sort((a, b) => a.timestamp - b.timestamp);
    const earliest = ordered[0]!;
    const latest = ordered[ordered.length - 1]!;
    const counts = new Map<string, number>();
    for (const message of ordered) {
      for (const address of participantsOf(message)) {
        counts.set(address, (counts.get(address) ?? 0) + 1);
      }
    }
    const subject =
      ordered.map((message) => cleanSubject(message.subject)).find(Boolean) ?? "(no subject)";
    return {
      id:
        ordered.find((message) => message.threadId?.trim())?.threadId?.trim() ||
        normalizeMessageId(earliest.messageId) ||
        `${normalizeSubject(subject)}|${earliest.id}`,
      subject,
      messages: ordered,
      participants: [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([address]) => address),
      latestAt: latest.timestamp,
      attachmentCount: ordered.reduce((sum, message) => sum + crmAttachmentCount(message), 0),
      snippet: latest.text.replace(/\s+/g, " ").trim().slice(0, 160),
      duplicateCount: 0,
    };
  });

  if (duplicateIds.size) {
    const bySubjectSender = new Map<string, CrmEmailThread>();
    for (const thread of threads) {
      for (const message of thread.messages) {
        bySubjectSender.set(
          `${normalizeSubject(message.subject)}|${extractAddress(message.from)}`,
          thread,
        );
      }
    }
    for (const email of input) {
      if (!duplicateIds.has(email.id)) continue;
      const thread = bySubjectSender.get(
        `${normalizeSubject(email.subject)}|${extractAddress(email.from)}`,
      );
      if (thread) thread.duplicateCount += 1;
    }
  }

  return threads.sort((a, b) => b.latestAt - a.latestAt);
}
