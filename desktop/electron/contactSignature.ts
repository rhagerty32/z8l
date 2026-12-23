import { clipMime, joinOwnSignatures } from "./gmailMap.js";
import { parseProfile } from "./personProfile.js";
import { peelPlainSignature, type PeelHints } from "./signatureParse.js";
import { initialsFrom, nameSourceOf } from "./personNames.js";
import type { MailCache, Message, Person } from "./types.js";

/**
 * Contact details read from email signatures, kept per address.
 *
 * Older builds (before this fix) also read signatures out of the quoted history, so a contact could
 * pick up the name, phone, website or address of whoever wrote an earlier message in the thread, and
 * the same address could be listed several times. Cached messages keep the raw HTML, so the sender's
 * own signature can be worked out again from it. The renderer used to copy a signature name over a
 * name from the sender's own From header as well; names that still match a signature and not the
 * sender's own From name are put back.
 */

const SIGNATURE_FIELDS = ["title", "company", "phone", "website", "address"] as const;
type SignatureField = (typeof SIGNATURE_FIELDS)[number];



function fold(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}


/** The signature in the part of the stored raw body that this sender wrote, never one in the quoted history. */
export function ownSignatureOf(
  message: Pick<Message, "rawHtmlBody" | "body" | "signatureBody" | "isPartial">,
  hints: PeelHints = {},
): string {
  if (message.isPartial) return "";
  const raw = message.rawHtmlBody?.trim();
  if (raw) {
    return clipMime({ mimeType: "text/html", body: { data: Buffer.from(raw, "utf8").toString("base64url") } }, hints).signatureBody?.trim() ?? "";
  }
  // Plain-text mail never stored quoted signatures in `signatureBody`. Keep what is there, but cut it
  // at a quoted-reply line in case an older build copied the history in.
  const plain = [message.body, message.signatureBody].filter(Boolean).join("\n");
  if (hints.knownSignature && plain.trim()) {
    const peeled = peelPlainSignature(plain, hints);
    if (peeled.signature) return cutAtQuote(peeled.signature);
  }
  return cutAtQuote(message.signatureBody ?? "");
}

function reclipHtmlMessage(message: Message, hints: PeelHints): Message | null {
  const raw = message.rawHtmlBody?.trim();
  if (!raw) return null;
  const clipped = clipMime({ mimeType: "text/html", body: { data: Buffer.from(raw, "utf8").toString("base64url") } }, hints);
  return {
    ...message,
    body: clipped.body || message.body,
    htmlBody: clipped.htmlBody ?? message.htmlBody,
    rawHtmlBody: clipped.rawHtml ?? raw,
    quotedBody: clipped.quoted,
    signatureBody: clipped.signatureBody,
  };
}

const QUOTE_LINE = /^(On .{8,240}wrote:|-----Original Message-----|Begin forwarded message:|From:\s.+)$/i;

export function cutAtQuote(signature: string): string {
  const lines = signature.split("\n");
  const cut = lines.findIndex((line, index) => index > 0 && QUOTE_LINE.test(line.trim()));
  return (cut < 0 ? lines : lines.slice(0, cut)).join("\n").trim();
}

function localTokens(email: string): string[] {
  return (email.split("@")[0] ?? "")
    .toLowerCase()
    .split(/[._+\-]+/)
    .filter((token) => token.length >= 2);
}

/** Does this name plausibly belong to this address: a word of it appears in the local part, or the reverse. */
export function nameFitsEmail(name: string, email: string): boolean {
  const locals = localTokens(email);
  const local = (email.split("@")[0] ?? "").toLowerCase();
  const words = fold(name)
    .split(" ")
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter((word) => word.length >= 2);
  if (!words.length || !local) return false;
  return words.some((word) => local.includes(word) || locals.some((token) => word.includes(token)));
}

type SignatureDetails = Record<SignatureField, string> & { signatureText: string; names: string[] };

function emptyDetails(): SignatureDetails {
  return { title: "", company: "", phone: "", website: "", address: "", signatureText: "", names: [] };
}

/**
 * Rebuild every contact's signature-derived details from the signatures of messages that contact sent,
 * and undo signature names that replaced a better name. Returns the same cache object when nothing changed.
 */
export function healContactSignatures(cache: MailCache): { cache: MailCache; changed: boolean } {
  const messages: Record<string, Message[]> = {};
  let messagesChanged = false;
  const ownBySender = new Map<string, string[]>();
  /** Senders with at least one full (non-partial) cached message. Only those can be rebuilt. */
  const fullSenders = new Set<string>();
  const fromNamesBySender = new Map<string, string[]>();

  for (const [conversationID, list] of Object.entries(cache.messages)) {
    let listChanged = false;
    const nextList = list.map((message) => {
      const sender = message.from.toLowerCase();
      if (message.fromName?.trim()) {
        const list = fromNamesBySender.get(sender) ?? [];
        if (!list.some((name) => fold(name) === fold(message.fromName!))) list.push(message.fromName.trim());
        fromNamesBySender.set(sender, list);
      }
      if (message.isPartial) return message;
      fullSenders.add(sender);
      const known = cache.people[sender];
      const hints = {
        senderEmail: sender,
        senderName: message.fromName || known?.name,
        knownSignature: known?.signatureText,
      };
      const clipped = reclipHtmlMessage(message, { senderEmail: sender, senderName: message.fromName });
      const own = (clipped?.signatureBody ?? ownSignatureOf(clipped ?? message, hints)).trim();
      if (own) {
        const list = ownBySender.get(sender) ?? [];
        list.push(own);
        ownBySender.set(sender, list);
      }
      const stored = (message.signatureBody ?? "").trim();
      const htmlSame = !clipped || (clipped.htmlBody ?? "") === (message.htmlBody ?? "");
      const bodySame = !clipped || (clipped.body ?? "") === (message.body ?? "");
      const quoteSame = !clipped || (clipped.quotedBody ?? "") === (message.quotedBody ?? "");
      if (stored === own && htmlSame && bodySame && quoteSame) return message;
      listChanged = true;
      const next = { ...(clipped ?? message) };
      if (own) next.signatureBody = own;
      else delete next.signatureBody;
      return next;
    });
    messages[conversationID] = listChanged ? nextList : list;
    if (listChanged) messagesChanged = true;
  }

  const selfEmails = new Set(
    [cache.account?.email, ...(cache.account?.selfEmails ?? [])].filter(Boolean).map((email) => email!.toLowerCase()),
  );
  const people: MailCache["people"] = {};
  let peopleChanged = false;
  for (const [key, person] of Object.entries(cache.people)) {
    const email = (person.email || key).toLowerCase();
    if (!fullSenders.has(email) || person.signatureLocked) {
      // A locked signature is the user's mark. A contact with no full message has nothing to rebuild from.
      people[key] = person;
      continue;
    }
    const own = joinOwnSignatures(ownBySender.get(email) ?? []);
    const details = emptyDetails();
    if (own) {
      const profile = parseProfile(own, person.name, email);
      for (const field of SIGNATURE_FIELDS) details[field] = profile[field];
      details.signatureText = own;
      if (profile.inferredName) details.names.push(profile.inferredName);
    }
    let next: Person = { ...person };
    const storedSignature = (person.signatureText ?? "").trim();
    for (const field of SIGNATURE_FIELDS) {
      const value = details[field] || undefined;
      if ((next[field] || undefined) !== value) {
        if (value) next[field] = value;
        else delete next[field];
      }
    }
    if ((next.signatureText || undefined) !== (details.signatureText || undefined)) {
      if (details.signatureText) next.signatureText = details.signatureText;
      else delete next.signatureText;
    }

    next = healName(next, email, {
      fromNames: fromNamesBySender.get(email) ?? [],
      ownSignatureNames: details.names,
      storedSignature,
      isSelf: selfEmails.has(email),
    });

    if (JSON.stringify(next) === JSON.stringify(person)) {
      people[key] = person;
    } else {
      people[key] = next;
      peopleChanged = true;
    }
  }

  if (!messagesChanged && !peopleChanged) return { cache, changed: false };
  return {
    cache: {
      ...cache,
      messages: messagesChanged ? messages : cache.messages,
      people: peopleChanged ? people : cache.people,
    },
    changed: true,
  };
}

function healName(
  person: Person,
  email: string,
  context: { fromNames: string[]; ownSignatureNames: string[]; storedSignature: string; isSelf: boolean },
): Person {
  if (person.nameLocked || context.isSelf) return person;
  const source = nameSourceOf(person);
  if (source === "contact") return person;
  const current = fold(person.name);
  const seen = (person.seenNames ?? []).map(fold);
  const fromNames = [...context.fromNames, ...(person.seenNames ?? [])];
  if (fromNames.some((name) => fold(name) === current) || seen.includes(current)) return person;

  // Names that were read from a signature, old or new. A name that is in the stored (possibly
  // contaminated) signature, or equals a name from the sender's own signature, came from a signature.
  const storedLines = context.storedSignature.split("\n").map(fold).filter(Boolean);
  const signatureNames = new Set([...storedLines, ...context.ownSignatureNames.map(fold)]);
  const fromSignature = source === "signature" || signatureNames.has(current);
  if (!fromSignature) return person;

  const replacement = bestFromName(person, context.fromNames);
  if (replacement) {
    if (fold(replacement) === current) return person;
    return { ...person, name: replacement, initials: initialsFrom(replacement), nameSource: "header" };
  }
  const ownName = context.ownSignatureNames.find((name) => nameFitsEmail(name, email));
  if (ownName) {
    if (fold(ownName) === current) return person;
    return { ...person, name: ownName, initials: initialsFrom(ownName), nameSource: "signature" };
  }
  if (nameFitsEmail(person.name, email)) return person;
  const local = email.split("@")[0] || email;
  return { ...person, name: local, initials: initialsFrom(local), nameSource: "local" };
}

function bestFromName(person: Person, fromNames: string[]): string | undefined {
  const candidates = [...(person.seenNames ?? []), ...fromNames].map((name) => name.trim()).filter(Boolean);
  // Prefer a fuller name ("Dean Morales" over "Dean").
  candidates.sort((a, b) => Number(b.includes(" ")) - Number(a.includes(" ")) || b.length - a.length);
  return candidates[0];
}

