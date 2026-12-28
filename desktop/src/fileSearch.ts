/**
 * Files in the command bar (#34). Every attachment the mailbox holds is a search result: matched by
 * file name, sender and thread subject, filtered by `type:` / `filename:` / `from:`.
 *
 * Pure: no React, no IPC. The caller hands in the dedupe so each file shows once per thread (#24).
 * The mailbox is already in memory, so the "index" is a per-thread file list built once for each
 * version of that thread's messages and thrown away with them; a search is then one pass over plain
 * strings. Files that are still only on Gmail arrive in the same lists once the main process caches
 * the threads that carry them (`searchFiles` in the sync worker).
 */
import type { AppState } from "./store.ts";
import type { Attachment, Conversation, Message, Person } from "./types.ts";
import { conversationTitle } from "./format.ts";
import { bubbleName, selfEmailSet } from "./person.ts";

export type FileType = "pdf" | "image" | "doc" | "sheet";
export const FILE_TYPES: FileType[] = ["pdf", "image", "doc", "sheet"];
export const FILE_TYPE_LABEL: Record<FileType, string> = { pdf: "PDF", image: "Image", doc: "Doc", sheet: "Sheet" };
/** Plural for prose: “No sheets named …”. */
export const FILE_TYPE_NOUN: Record<FileType, string> = { pdf: "PDFs", image: "images", doc: "docs", sheet: "sheets" };
export const FILE_TYPE_HINT: Record<FileType, string> = {
  pdf: "PDF files",
  image: "JPG, PNG, HEIC, GIF",
  doc: "Word, Pages, Google Docs, TXT",
  sheet: "Excel, Numbers, CSV",
};
const EXT: Record<FileType, string[]> = {
  pdf: ["pdf"],
  image: ["jpg", "jpeg", "png", "gif", "heic", "heif", "webp", "tif", "tiff"],
  doc: ["doc", "docx", "pages", "odt", "rtf", "txt", "md", "gdoc"],
  sheet: ["xls", "xlsx", "csv", "numbers", "ods", "gsheet"],
};
const TYPE_OF_EXT = new Map<string, FileType>(FILE_TYPES.flatMap((type) => EXT[type].map((ext) => [ext, type] as const)));
const ALIASES: Record<string, FileType> = {
  pdf: "pdf",
  pdfs: "pdf",
  image: "image",
  images: "image",
  img: "image",
  photo: "image",
  photos: "image",
  doc: "doc",
  docs: "doc",
  document: "doc",
  sheet: "sheet",
  sheets: "sheet",
  spreadsheet: "sheet",
  xls: "sheet",
};

/** A file's type group, from its extension (an image with no known extension still counts as an image). */
export function fileTypeOf(file: Pick<Attachment, "filename" | "kind">): FileType | null {
  const dot = file.filename.lastIndexOf(".");
  const ext = dot >= 0 ? file.filename.slice(dot + 1).toLowerCase() : "";
  const known = TYPE_OF_EXT.get(ext);
  if (known) return known;
  return file.kind === "image" ? "image" : null;
}

/** `pdf`, `PDFs`, `sheet`, or an unambiguous start such as `ima`. Null when it is not a type. */
export function fileTypeFromValue(value: string): FileType | null {
  const v = value.trim().toLowerCase();
  if (!v) return null;
  const alias = ALIASES[v];
  if (alias) return alias;
  const starts = FILE_TYPES.filter((type) => type.startsWith(v));
  return starts.length === 1 ? starts[0] : null;
}

/** Calendar invites never count as files; z8l hides them everywhere else too. */
export function isCalendarFile(file: Pick<Attachment, "filename" | "mimeType">): boolean {
  return /\.ics$/i.test(file.filename) || file.mimeType === "text/calendar";
}

export type FileQuery = {
  /** Plain words, lowercase, quotes removed. */
  terms: string[];
  type: FileType | null;
  /** `type:` was typed (even if the value is not a type yet). */
  typeToken: string | null;
  filename: string | null;
  from: string | null;
  subject: string | null;
  /** `type:` or `filename:` makes this a file search: Files only, no commands or threads. */
  fileOnly: boolean;
  /** An operator that files cannot answer (to:, label:, is:, in:, has:something-else). There is no Files section. */
  unsupported: boolean;
};

export function parseFileQuery(query: string): FileQuery {
  const out: FileQuery = {
    terms: [],
    type: null,
    typeToken: null,
    filename: null,
    from: null,
    subject: null,
    fileOnly: false,
    unsupported: false,
  };
  for (const part of query.trim().split(/\s+/).filter(Boolean)) {
    const match = /^([a-z]+):(.*)$/i.exec(part);
    if (!match) {
      const word = part.replace(/["“”]/g, "").toLowerCase();
      if (word) out.terms.push(word);
      continue;
    }
    const op = match[1].toLowerCase();
    const value = match[2].replace(/["“”]/g, "").toLowerCase();
    if (op === "type") {
      out.type = fileTypeFromValue(value);
      out.typeToken = part;
      out.fileOnly = true;
    } else if (op === "filename") {
      out.filename = value || null;
      out.fileOnly = true;
    } else if (op === "from") {
      out.from = value || null;
    } else if (op === "subject") {
      out.subject = value || null;
    } else if (op === "has" && ["attachment", "attachments", "file", "files"].includes(value)) {
      // Every result is a file already.
    } else if (["to", "label", "is", "in", "has", "cc", "bcc"].includes(op)) {
      out.unsupported = true;
    } else {
      // “re:”, “http:” and the like are words.
      out.terms.push(part.toLowerCase());
    }
  }
  return out;
}

/** True when there is anything to look for. A bare `type:` with no value yet is not a search. */
export function hasFileCriteria(q: FileQuery): boolean {
  if (q.unsupported) return false;
  return q.terms.length > 0 || q.type !== null || q.filename !== null || q.from !== null || q.subject !== null;
}

export function withoutTypeToken(query: string): string {
  return query
    .split(/\s+/)
    .filter((part) => part && !/^type:/i.test(part))
    .join(" ")
    .trim();
}

/** Write or replace `type:…` in the query. Null removes it. The query stays the one source of truth. */
export function withType(query: string, type: FileType | null): string {
  const base = withoutTypeToken(query);
  if (type) return base ? `${base} type:${type} ` : `type:${type} `;
  return base ? `${base} ` : "";
}

/** Character positions of every term inside the file name, for the hit highlight. */
export function nameIndexes(name: string, terms: string[]): number[] {
  const low = name.toLowerCase();
  const out = new Set<number>();
  for (const term of terms) {
    if (!term) continue;
    let at = low.indexOf(term);
    while (at >= 0) {
      for (let i = 0; i < term.length; i++) out.add(at + i);
      at = low.indexOf(term, at + term.length);
    }
  }
  return [...out].sort((a, b) => a - b);
}

export type FileHit = {
  /** `conversationID:attachmentID`, stable across searches. */
  key: string;
  file: Attachment;
  message: Message;
  conversation: Conversation;
  subject: string;
  sender: string;
  score: number;
  /** A word hit the file name. Files lead the command bar only when this is true. */
  byName: boolean;
  indexes: number[];
};

type IndexedFile = {
  file: Attachment;
  message: Message;
  /** Lowercase file name. */
  name: string;
  type: FileType | null;
  /** Lowercase sender address. */
  from: string;
  at: number;
};

type ThreadFiles = { dedupe: unknown; files: IndexedFile[] };

/** Per thread, keyed by the thread's message array. A synced change replaces the array and drops its entry. */
const threadFiles = new WeakMap<Message[], ThreadFiles>();

export type UniqueFiles = (messages: Message[]) => { file: Attachment; message: Message }[];

function indexThread(messages: Message[], uniqueFiles: UniqueFiles, dedupeKey: unknown): IndexedFile[] {
  const hit = threadFiles.get(messages);
  if (hit && hit.dedupe === dedupeKey) return hit.files;
  const files: IndexedFile[] = [];
  for (const { file, message } of uniqueFiles(messages)) {
    if (isCalendarFile(file)) continue;
    files.push({
      file,
      message,
      name: file.filename.toLowerCase(),
      type: fileTypeOf(file),
      from: message.from.toLowerCase(),
      at: Date.parse(message.sentAt) || 0,
    });
  }
  threadFiles.set(messages, { dedupe: dedupeKey, files });
  return files;
}

/** Where a term sits in a file name: 4 at the start of a word, 3 inside one, 0 when absent. */
function nameScore(name: string, term: string): number {
  let at = name.indexOf(term);
  if (at < 0) return 0;
  while (at >= 0) {
    if (at === 0 || !/[a-z0-9]/.test(name[at - 1])) return 4;
    at = name.indexOf(term, at + 1);
  }
  return 3;
}

export type FileSearchInput = Pick<AppState, "conversations" | "messages" | "people" | "account"> & {
  google?: { email?: string | null } | null;
};

export function senderLabel(message: Message, people: Record<string, Person>, self: Set<string>): string {
  if (message.fromSelf || self.has(message.from.toLowerCase())) return "You";
  return bubbleName(message, people[message.from.toLowerCase()] ?? people[message.from]);
}

/**
 * Every file that matches. Best first; ties newest first. `dedupeKey` is anything that changes when
 * the dedupe could change (the hash map), so a thread is re-indexed when a hash arrives.
 */
export function searchFiles(
  input: FileSearchInput,
  query: string,
  uniqueFiles: UniqueFiles,
  dedupeKey: unknown = null,
  limit = 60,
): { hits: FileHit[]; total: number } {
  const q = parseFileQuery(query);
  if (!hasFileCriteria(q)) return { hits: [], total: 0 };
  const self = selfEmailSet(input.account, input.google?.email);
  const bonus = q.type || q.filename ? 2 : 0;
  const nameWords = q.filename ? [...q.terms, q.filename] : q.terms;
  type Scored = { entry: IndexedFile; conversation: Conversation; score: number; byName: boolean };
  const scored: Scored[] = [];
  for (const conversation of input.conversations) {
    const messages = input.messages[conversation.id];
    if (!messages || messages.length === 0) continue;
    const files = indexThread(messages, uniqueFiles, dedupeKey);
    if (files.length === 0) continue;
    let subject: string | null = null;
    const subjectOf = () => (subject ??= conversationTitle(conversation, input.people, self).toLowerCase());
    for (const entry of files) {
      if (q.type && entry.type !== q.type) continue;
      if (q.filename && !entry.name.includes(q.filename)) continue;
      let people: string | null = null;
      const peopleOf = () =>
        (people ??= `${self.has(entry.from) || entry.message.fromSelf ? "you " : ""}${input.people[entry.message.from]?.name?.toLowerCase() ?? entry.message.fromName?.toLowerCase() ?? ""} ${entry.from}`);
      if (q.from && !peopleOf().includes(q.from)) continue;
      if (q.subject && !subjectOf().includes(q.subject)) continue;
      let score = 0;
      let byName = false;
      let ok = true;
      for (const term of q.terms) {
        const inName = nameScore(entry.name, term);
        if (inName > 0) {
          score += inName;
          byName = true;
        } else if (peopleOf().includes(term)) score += 1.2;
        else if (subjectOf().includes(term)) score += 1;
        else {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (q.filename) byName = true;
      scored.push({ entry, conversation, score: score + bonus, byName });
    }
  }
  scored.sort((a, b) => b.score - a.score || b.entry.at - a.entry.at);
  const hits = scored.slice(0, limit).map(({ entry, conversation, score, byName }): FileHit => ({
    key: `${conversation.id}:${entry.file.id}`,
    file: entry.file,
    message: entry.message,
    conversation,
    subject: conversationTitle(conversation, input.people, self),
    sender: senderLabel(entry.message, input.people, self),
    score,
    byName,
    indexes: nameIndexes(entry.file.filename, nameWords),
  }));
  return { hits, total: scored.length };
}

export type RailHit = number[];

/**
 * The Files view filter: file name, a type word (3+ letters, `pdf`, `sheet`…) or the sender, every
 * word must hit. Returns the highlight positions in the name (empty when only the sender or the type
 * matched), or null when the file does not match.
 */
export function railMatches(file: Attachment, sender: string, query: string): RailHit | null {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const type = fileTypeOf(file);
  const name = file.filename.toLowerCase();
  const stem = file.filename.replace(/\.[^.]+$/, "");
  const stemLow = stem.toLowerCase();
  const marked: string[] = [];
  for (const term of terms) {
    if (name.includes(term)) {
      // A word that only hits the extension is not worth a highlight.
      if (stemLow.includes(term)) marked.push(term);
      continue;
    }
    const asType = term.length >= 3 ? fileTypeFromValue(term) : null;
    if (asType && asType === type) continue;
    if (sender.toLowerCase().includes(term)) continue;
    return null;
  }
  return nameIndexes(stem, marked);
}

/** Same words, same operators, any case or spacing, is the same Gmail question. */
export function fileQueryKey(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ");
}

export const FILE_SEARCH_RATE_LIMITED = "Gmail is rate limited. Try again in a moment.";

/**
 * What to tell someone when Gmail could not be checked for older files. The main process sends its own
 * plain sentences for the known cases; anything else (a network or HTTP error) gets a short, honest reason.
 */
export function fileSearchErrorText(error: string | null | undefined): string {
  const raw = (error ?? "").trim();
  if (/rate.?limit|quota|too many requests|\b429\b/i.test(raw)) return FILE_SEARCH_RATE_LIMITED;
  if (/connect google/i.test(raw)) return "Connect Google to search all mail.";
  if (/network|fetch failed|offline|timed? ?out|ENOTFOUND|ECONN|EAI_AGAIN|couldn.t reach/i.test(raw)) {
    return "Check your connection and try again.";
  }
  return "Try again in a moment.";
}

/** Whether to ask Gmail for older files too. Needs a real mailbox and enough to look for. */
export function canAskGmailForFiles(query: string, state: { google: unknown; uiPreview: boolean }): boolean {
  if (!state.google || state.uiPreview) return false;
  const q = parseFileQuery(query);
  if (!hasFileCriteria(q)) return false;
  // One letter matches half the mailbox; wait for a second one unless a type narrows it.
  const typed = [...q.terms, q.filename ?? "", q.from ?? "", q.subject ?? ""].join("").length;
  return q.type !== null || typed >= 2;
}
