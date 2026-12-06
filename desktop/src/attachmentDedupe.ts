import type { Attachment, Message } from "./types.ts";

/**
 * Repeated attachments (#24). A file is a repeat when its decoded bytes hash to the same SHA-256 as an
 * earlier file in the same thread. Size and type only decide which files are worth hashing; they are never proof.
 *
 * Pure: no React, no IPC. Hashes arrive keyed `gmailMessageID|partKey` (see `dedupeKey`).
 */

export type SentCopy = { file: Attachment; message: Message };

/** One distinct file in a thread, as the Files view, inspector and palette list it. */
export type ThreadFile = {
  file: Attachment;
  message: Message;
  /** Distinct messages that carry this exact file. Only set when 2 or more, never 1. */
  copies?: number;
  /** One entry per message that carries it, oldest first. Only set when `copies` is. */
  sends?: SentCopy[];
  /** Parts in this message with the same bytes (Outlook sometimes attaches a file twice). */
  inMessage?: number;
};

export type Original = { file: Attachment; message: Message };

export type DedupeInfo = {
  /** Set on a repeat in a later message: it leaves the bubble and shows under "(hidden)". */
  duplicateOf?: Original;
  /** A part with no card of its own: a second copy inside one message. Counted in `inMessage`, listed nowhere. */
  hidden?: boolean;
  /** Distinct messages carrying this file. Meaningful on the original. */
  copies: number;
  /** Parts in this message with these bytes. On the original it drives "×2"; on a repeat, the "×2" in the popover. */
  inMessage: number;
  /** On the original: one send per message, oldest first. */
  sends: SentCopy[];
};

export type DedupeIndex = Map<string, DedupeInfo>;
export type Hashes = Readonly<Record<string, string>>;
/** Files the caller never wants considered, e.g. junk or hidden Outlook chips. */
export type Ignore = (file: Attachment, message: Message) => boolean;

export const MAX_HASH_BYTES = 10_000_000;

/** Gmail's part id when known. It stays put between fetches, unlike the attachment id. */
export function partKeyOf(file: Attachment): string {
  return file.partId ?? `${file.filename}|${file.byteCount}`;
}

export function hashKey(gmailMessageID: string, file: Attachment): string {
  return `${gmailMessageID}|${partKeyOf(file)}`;
}

/** `gmailMessageID|partKey`, or null for a file that did not come from Gmail. */
export function dedupeKey(file: Attachment, message: Message): string | null {
  const id = message.gmailMessageID ?? file.gmailMessageID;
  return id ? hashKey(id, file) : null;
}

function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot < 0 || dot === filename.length - 1) return "";
  const ext = filename.slice(dot + 1).toLowerCase();
  return ext === "jpeg" ? "jpg" : ext;
}

function mimeOf(file: Attachment): string {
  const mime = (file.mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  return mime === "application/octet-stream" ? "" : mime;
}

const CALENDAR_MIME = new Set(["text/calendar", "application/ics", "text/x-vcalendar", "application/x-ics"]);
const CALENDAR_EXT = new Set(["ics", "vcs", "ifb", "ical"]);

/** Invites, updates and cancellations often share a name and size. Each one stays visible. */
export function isCalendarFile(file: Attachment): boolean {
  return CALENDAR_MIME.has(mimeOf(file)) || CALENDAR_EXT.has(extensionOf(file.filename));
}

/** Only synced Gmail files with a known size can be hashed and hidden. Drafts, outgoing and local files never are. */
export function isDedupeEligible(file: Attachment, message: Message): boolean {
  if (!(message.gmailMessageID ?? file.gmailMessageID)) return false;
  if (!file.gmailAttachmentID) return false;
  if (file.dataURL || file.fileURL) return false;
  if (message.isDraft || message.scheduledAt) return false;
  if (!(file.byteCount > 0)) return false;
  return !isCalendarFile(file);
}

type Occurrence = { file: Attachment; message: Message; order: number };

function occurrencesOf(messages: Message[], ignore?: Ignore): Occurrence[] {
  const out: Occurrence[] = [];
  let order = 0;
  for (const message of messages) {
    for (const file of message.attachments) {
      order += 1;
      if (ignore?.(file, message)) continue;
      if (!isDedupeEligible(file, message)) continue;
      out.push({ file, message, order });
    }
  }
  // Oldest first. Equal times keep the order Gmail gave us.
  return out.sort((a, b) => {
    const diff = Date.parse(a.message.sentAt) - Date.parse(b.message.sentAt);
    return Number.isFinite(diff) && diff !== 0 ? diff : a.order - b.order;
  });
}

function typeKeys(file: Attachment): string[] {
  const keys = [mimeOf(file), extensionOf(file.filename)].filter(Boolean);
  return keys.length ? keys : [file.kind];
}

/**
 * Cheap candidate check, no downloads: same byte count and a shared MIME type or extension, in groups of 2 or more.
 * The file name is not compared, because forwards rename files. Each group is oldest first.
 */
export function candidateGroups(messages: Message[], ignore?: Ignore): Occurrence[][] {
  const occ = occurrencesOf(messages, ignore);
  const parent = occ.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const seen = new Map<string, number>();
  occ.forEach((o, i) => {
    for (const type of typeKeys(o.file)) {
      const key = `${o.file.byteCount}|${type}`;
      const other = seen.get(key);
      if (other === undefined) seen.set(key, i);
      else parent[find(i)] = find(other);
    }
  });
  const groups = new Map<number, Occurrence[]>();
  occ.forEach((o, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), o]);
  });
  return [...groups.values()].filter((group) => group.length > 1);
}

export type HashTarget = { file: Attachment; message: Message; gmailMessageID: string; partKey: string; key: string };

/** Candidates that still have no saved hash and are small enough to hash in the background. */
export function hashTargets(messages: Message[], hashes: Hashes, ignore?: Ignore): HashTarget[] {
  const out: HashTarget[] = [];
  for (const group of candidateGroups(messages, ignore)) {
    for (const { file, message } of group) {
      const key = dedupeKey(file, message);
      if (!key || hashes[key] || file.byteCount > MAX_HASH_BYTES) continue;
      out.push({ file, message, gmailMessageID: (message.gmailMessageID ?? file.gmailMessageID)!, partKey: partKeyOf(file), key });
    }
  }
  return out;
}

/** Every Gmail message id that has a candidate, so one local read can load all saved hashes. */
export function candidateMessageIDs(messages: Message[], ignore?: Ignore): string[] {
  const ids = new Set<string>();
  for (const group of candidateGroups(messages, ignore)) {
    for (const { file, message } of group) {
      const id = message.gmailMessageID ?? file.gmailMessageID;
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

/**
 * Per file id: what to do with it. The oldest file of each confirmed group is the original and stays.
 * Files without a confirmed match get no entry, so nothing is ever hidden on a guess.
 */
export function markDuplicates(messages: Message[], hashes: Hashes, ignore?: Ignore): DedupeIndex {
  const index: DedupeIndex = new Map();
  for (const group of candidateGroups(messages, ignore)) {
    const byHash = new Map<string, Occurrence[]>();
    for (const o of group) {
      const key = dedupeKey(o.file, o.message);
      const hash = key ? hashes[key] : undefined;
      if (hash) byHash.set(hash, [...(byHash.get(hash) ?? []), o]);
    }
    for (const members of byHash.values()) {
      if (members.length < 2) continue;
      const original = members[0]!;
      const perMessage = new Map<string, Occurrence[]>();
      for (const o of members) perMessage.set(o.message.id, [...(perMessage.get(o.message.id) ?? []), o]);
      const sends = [...perMessage.values()].map((list) => ({ file: list[0]!.file, message: list[0]!.message }));
      index.set(original.file.id, {
        copies: sends.length,
        inMessage: perMessage.get(original.message.id)!.length,
        sends,
      });
      for (const [messageID, list] of perMessage) {
        const [first, ...rest] = list as [Occurrence, ...Occurrence[]];
        if (messageID === original.message.id) {
          for (const o of list) if (o !== original) index.set(o.file.id, { hidden: true, copies: 1, inMessage: 1, sends: [] });
          continue;
        }
        index.set(first.file.id, {
          duplicateOf: { file: original.file, message: original.message },
          copies: 1,
          inMessage: list.length,
          sends: [],
        });
        for (const o of rest) index.set(o.file.id, { hidden: true, copies: 1, inMessage: 1, sends: [] });
      }
    }
  }
  return index;
}

/** A part that should not draw a card in its bubble. */
export function isHiddenInBubble(info: DedupeInfo | undefined): boolean {
  return Boolean(info?.duplicateOf || info?.hidden);
}

/**
 * One entry per distinct file. `messages` decides the order; the original's message is the one shown.
 */
export function uniqueFilesInMessages(messages: Message[], index: DedupeIndex, ignore?: Ignore): ThreadFile[] {
  const out: ThreadFile[] = [];
  for (const message of messages) {
    for (const file of message.attachments) {
      if (ignore?.(file, message)) continue;
      const info = index.get(file.id);
      if (isHiddenInBubble(info)) continue;
      const entry: ThreadFile = { file, message };
      if (info && info.copies > 1) {
        entry.copies = info.copies;
        entry.sends = info.sends;
      }
      if (info && info.inMessage > 1) entry.inMessage = info.inMessage;
      out.push(entry);
    }
  }
  return out;
}

export type HiddenRepeat = {
  /** The repeat as it sits in this message. */
  file: Attachment;
  original: Original;
  /** Parts in this message with these bytes. */
  count: number;
};

/** What the "(hidden)" button lists for one message: confirmed repeats of an earlier file, one row per original. */
export function hiddenRepeatsFor(message: Message, index: DedupeIndex, ignore?: Ignore): HiddenRepeat[] {
  const out: HiddenRepeat[] = [];
  const seen = new Set<string>();
  for (const file of message.attachments) {
    if (ignore?.(file, message)) continue;
    const info = index.get(file.id);
    if (!info?.duplicateOf || seen.has(info.duplicateOf.file.id)) continue;
    seen.add(info.duplicateOf.file.id);
    out.push({ file, original: info.duplicateOf, count: info.inMessage });
  }
  return out;
}

/** "Same file Maya sent Nov 30". The date is what tells two same-name files apart. */
export function sameFileLine(firstName: string, sentAt: string): string {
  const date = new Date(sentAt);
  const when = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `Same file ${firstName} sent ${when}`;
}

export function hiddenButtonLabel(count: number): { title: string; aria: string } {
  return {
    title: count === 1 ? "1 attachment already in this conversation" : `${count} attachments already in this conversation`,
    aria: `${count} hidden ${count === 1 ? "attachment" : "attachments"}, already in this conversation. Show`,
  };
}

/** The line under a file in the Files tile, inspector and person popover. N is never 1. */
export function sentTimesLabel(copies: number): string {
  return `Sent ${copies} times`;
}

export type HiddenRow = {
  key: string;
  original: Original;
  /** First line: the original's file name. */
  name: string;
  /** "×2" when the repeat was attached twice in that message. */
  times: string | null;
  /** Third line: "Same file Maya sent Nov 30". */
  why: string;
  /** Fourth line, only for a renamed forward: `Sent here as “SOW v3 (1).pdf”`. */
  sentAs: string | null;
};

/** One row per hidden file in the "(hidden)" popover. Every action on a row (jump, preview, download) targets the original. */
export function hiddenPopoverRows(repeats: HiddenRepeat[], firstName: (email: string) => string): HiddenRow[] {
  return repeats.map((repeat) => ({
    key: repeat.file.id,
    original: repeat.original,
    name: repeat.original.file.filename,
    times: repeat.count > 1 ? `\u00d7${repeat.count}` : null,
    why: sameFileLine(firstName(repeat.original.message.from), repeat.original.message.sentAt),
    sentAs: repeat.file.filename !== repeat.original.file.filename ? `Sent here as \u201c${repeat.file.filename}\u201d` : null,
  }));
}
