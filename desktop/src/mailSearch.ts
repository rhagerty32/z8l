import { scoreFields } from "./commandPaletteMatch.ts";
import { conversationTitle } from "./format.ts";
import { rankedPeople } from "./recipientRank.ts";
import type { Conversation, GmailLabel, Message, Person } from "./types";
import { FILE_TYPES, FILE_TYPE_HINT, fileTypeFromValue, fileTypeOf } from "./fileSearch.ts";
import {
  CATEGORY_VALUES,
  HAS_VALUES,
  aroundMatch,
  deliveredToMatches,
  htmlHasDocument,
  htmlHasDrive,
  htmlHasPresentation,
  htmlHasSpreadsheet,
  htmlHasYoutube,
  listIdMatches,
  messageHtml,
  normalizeCategory,
  parseAroundQuery,
  rfcMessageIdMatches,
} from "./mailSearchOps.ts";

import { claimLegacyStorage, scopedStorageKey, subscribeLocalStateAccount } from "./localStateAccount.ts";

const RECENT_KEY = "z8l.mailSearchRecent";

subscribeLocalStateAccount((account, previous) => {
  if (account && !previous) claimLegacyStorage(RECENT_KEY);
});

export const MAIL_SEARCH_RECENT_LIMIT = 5;

const OPERATORS = ["from", "to", "cc", "bcc", "subject", "label", "has", "is", "in", "type", "filename", "before", "after", "older_than", "newer_than", "larger", "smaller", "list", "category", "deliveredto", "rfc822msgid"] as const;

export type MailOperator = (typeof OPERATORS)[number];

export type MailQueryToken =
  | { kind: "text"; value: string; negated?: boolean }
  | { kind: "op"; op: MailOperator; value: string; negated?: boolean };

export type MailSuggestion = {
  id: string;
  title: string;
  subtitle: string;
  insert: string;
  icon: "search" | "tag" | "folder" | "paperclip";
};

export type MailSearchScope = {
  people: Record<string, Person>;
  labels: GmailLabel[];
  selfEmails: string[];
  snoozed: boolean;
};

export type MailHit = {
  score: number;
  titleIndexes: number[];
};

const OPERATOR_HINT: Record<MailOperator, string> = {
  from: "Sender",
  to: "Recipient",
  subject: "Words in the subject",
  label: "Label name",
  has: "attachment",
  is: "unread, read, pinned, starred, or important",
  in: "Mailbox",
  type: "pdf, image, doc, or sheet",
  filename: "Words in a file name",
  cc: "Cc recipient",
  bcc: "Bcc recipient",
  before: "Date, e.g. 2026/01/31",
  after: "Date, e.g. 2026/01/31",
  older_than: "Age, e.g. 30d, 6m, 1y",
  newer_than: "Age, e.g. 7d",
  larger: "Size, e.g. 10M",
  smaller: "Size, e.g. 500K",
  list: "Mailing list id",
  category: "Inbox category",
  deliveredto: "Delivered-To address",
  rfc822msgid: "RFC Message-ID",
};

const IS_VALUES = ["unread", "read", "pinned", "starred", "important", "snoozed"] as const;
const IN_VALUES = ["inbox", "sent", "drafts", "archive", "spam", "trash", "snoozed", "anywhere"] as const;

export function readRecentSearches(): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(scopedStorageKey(RECENT_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, MAIL_SEARCH_RECENT_LIMIT);
  } catch {
    return [];
  }
}

export function rememberRecentSearch(query: string) {
  const trimmed = query.trim();
  if (!trimmed || typeof localStorage === "undefined") return;
  const next = [trimmed, ...readRecentSearches().filter((item) => item !== trimmed)].slice(0, MAIL_SEARCH_RECENT_LIMIT);
  try {
    localStorage.setItem(scopedStorageKey(RECENT_KEY), JSON.stringify(next));
  } catch {
    // Storage can be full or blocked. Search still runs.
  }
}

export function tokenizeMailQuery(query: string): MailQueryToken[] {
  const raw = query.trim();
  if (!raw) return [];
  return raw.split(/\s+/).map((part) => {
    const negated = part.length > 1 && part.startsWith("-");
    const bare = negated ? part.slice(1) : part;
    const match = new RegExp(`^(${OPERATORS.join("|")}):(.*)$`, "i").exec(bare);
    if (!match) return negated ? { kind: "text", value: bare, negated } : { kind: "text", value: part };
    const token: MailQueryToken = {
      kind: "op",
      op: match[1].toLowerCase() as MailOperator,
      value: match[2],
    };
    if (negated) token.negated = true;
    return token;
  });
}

/** The token still being typed. A trailing space means the next token has not started. */
export function activeMailToken(query: string): string {
  if (!query || query.endsWith(" ")) return "";
  const parts = query.split(/\s+/);
  return parts[parts.length - 1] ?? "";
}

export function replaceActiveToken(query: string, insert: string): string {
  const match = /^(.*?)(\S*)$/.exec(query);
  return `${match?.[1] ?? ""}${insert}`;
}

function isOperator(value: string): value is MailOperator {
  return (OPERATORS as readonly string[]).includes(value);
}

export function mailOperatorSuggestions(
  query: string,
  input: {
    people: { name: string; email: string }[];
    labels: string[];
    self?: { name: string; email: string } | null;
  },
): MailSuggestion[] {
  const token = activeMailToken(query);
  if (!token) return [];
  const split = new RegExp(`^(${OPERATORS.join("|")}):(.*)$`, "i").exec(token.replace(/^-/, ""));
  if (!split) {
    const prefix = token.toLowerCase();
    return OPERATORS.filter((op) => op.startsWith(prefix)).map((op) => ({
      id: `op-${op}`,
      title: `${op}:`,
      subtitle: OPERATOR_HINT[op],
      insert: `${op}:`,
      icon: op === "label" ? "tag" : op === "in" ? "folder" : op === "type" || op === "filename" ? "paperclip" : "search",
    }));
  }

  const op = split[1].toLowerCase();
  if (!isOperator(op)) return [];
  const value = split[2].toLowerCase();
  if (op === "from" || op === "to" || op === "cc" || op === "bcc") return personSuggestions(op, value, input);
  if (op === "label") return labelSuggestions(value, input.labels);
  if (op === "type") {
    // A finished type (type:pdf) needs no suggestion: the Files section already shows the result.
    if ((FILE_TYPES as readonly string[]).includes(value)) return [];
    return FILE_TYPES.filter((id) => !value || id.startsWith(value)).map((id) => ({
      id: `op-type-${id}`, title: id, subtitle: FILE_TYPE_HINT[id], insert: `type:${id} `, icon: "paperclip" as const,
    }));
  }
  if (op === "filename") return [];
  if (op === "has") return enumSuggestions(op, value, HAS_VALUES);
  if (op === "category") {
    return enumSuggestions(
      op,
      value,
      CATEGORY_VALUES.map((item) => ({ id: item.id, title: item.id, subtitle: item.title })),
    );
  }
  if (op === "list" || op === "deliveredto" || op === "rfc822msgid") return [];
  if (op === "is") {
    return enumSuggestions(
      op,
      value,
      IS_VALUES.map((id) => ({
        id,
        title: id,
        subtitle:
          id === "pinned"
            ? "Pinned threads"
            : id === "starred"
              ? "Starred threads"
              : id === "important"
                ? "Important threads"
                : id === "unread"
                  ? "Unread threads"
                  : "Read threads",
      })),
    );
  }
  if (op === "in") {
    return enumSuggestions(
      op,
      value,
      IN_VALUES.map((id) => ({
        id,
        title: id,
        subtitle:
          id === "snoozed"
            ? "Snoozed threads"
            : id === "anywhere"
              ? "All mailboxes, including Trash and Spam"
              : id[0].toUpperCase() + id.slice(1),
      })),
    );
  }
  return [];
}

function enumSuggestions(
  op: MailOperator,
  value: string,
  options: { id: string; title: string; subtitle: string }[],
): MailSuggestion[] {
  return options
    .filter((option) => !value || option.id.startsWith(value) || (op === "has" && value === "file" && option.id === "attachment"))
    .map((option) => ({
      id: `op-${op}-${option.id}`,
      title: option.title,
      subtitle: option.subtitle,
      insert: `${op}:${option.id} `,
      icon: op === "in" ? "folder" : op === "label" ? "tag" : "search",
    }));
}

function personSuggestions(
  op: "from" | "to" | "cc" | "bcc",
  value: string,
  input: { people: { name: string; email: string }[]; self?: { name: string; email: string } | null },
): MailSuggestion[] {
  const selfEmail = input.self?.email.toLowerCase() ?? "";
  const ranked = input.people
    .filter((person) => person.email.toLowerCase() !== selfEmail)
    .map((person) => ({ person, rank: personRank(person, value) }))
    .filter((entry) => entry.rank > 0)
    .sort((a, b) => b.rank - a.rank || a.person.name.localeCompare(b.person.name))
    .slice(0, 6)
    .map((entry) => ({
      id: `op-${op}-${entry.person.email.toLowerCase()}`,
      title: entry.person.name || entry.person.email,
      subtitle: entry.person.email,
      insert: `${op}:${entry.person.email} `,
      icon: "search" as const,
    }));

  if (!input.self) return ranked;
  const me = input.self;
  const meRank = value === "" || "me".startsWith(value) || personRank(me, value) > 0;
  if (!meRank) return ranked;
  const meRow: MailSuggestion = {
    id: `op-${op}-me`,
    title: "Me",
    subtitle: me.email,
    insert: `${op}:${me.email} `,
    icon: "search",
  };
  return [meRow, ...ranked].slice(0, 6);
}

/**
 * The rest of `email` when `typed` is a prefix of that address.
 * A trailing space means the token is finished, so there is no completion.
 */
export function emailGhostSuffix(typed: string, email: string): string | null {
  if (!typed || typed !== typed.trim()) return null;
  const address = email.trim();
  if (address.length <= typed.length) return null;
  if (!address.toLowerCase().startsWith(typed.toLowerCase())) return null;
  return address.slice(typed.length);
}

export type EmailCompletion = {
  /** Characters drawn after the current query. */
  suffix: string;
  email: string;
  /** The search Tab runs. */
  apply: string;
};

/**
 * Inline completion for a single search token.
 * A bare name completes as `from:`. `from:` and `to:` keep that operator.
 */
export function emailCompletion(
  query: string,
  people: { name: string; email: string }[],
): EmailCompletion | null {
  if (!query || query !== query.trim()) return null;
  const parts = query.split(/\s+/);
  if (parts.length !== 1) return null;
  const token = parts[0] ?? "";
  const split = /^(from|to):(.*)$/i.exec(token);
  let op: "from" | "to" = "from";
  let value = token;
  if (split) {
    op = split[1]!.toLowerCase() as "from" | "to";
    value = split[2] ?? "";
  } else if (/^[a-z]+:/i.test(token)) {
    return null;
  }
  if (!value) return null;
  const ranked = rankedPeople(value, people as Person[], new Set());
  for (const person of ranked) {
    const suffix = emailGhostSuffix(value, person.email);
    if (!suffix) continue;
    return { suffix, email: person.email, apply: `${op}:${person.email}` };
  }
  return null;
}

function personRank(person: { name: string; email: string }, value: string): number {
  if (!value) return 1;
  const name = person.name.toLowerCase();
  const email = person.email.toLowerCase();
  if (name.startsWith(value)) return 5;
  if (email.startsWith(value)) return 4;
  if (name.includes(value)) return 3;
  if (email.includes(value)) return 2;
  return 0;
}

function labelSuggestions(value: string, labels: string[]): MailSuggestion[] {
  return labels
    .filter((name) => !value || name.toLowerCase().includes(value))
    .slice(0, 6)
    .map((name) => ({
      id: `op-label-${name.toLowerCase()}`,
      title: name,
      subtitle: "Label",
      insert: `label:${name} `,
      icon: "tag" as const,
    }));
}

export function mailSearchDirectory(input: {
  people: Record<string, Person>;
  conversations: Conversation[];
  messages: Record<string, Message[]>;
}): { name: string; email: string }[] {
  const seen = new Map<string, { name: string; email: string }>();
  const add = (email: string | undefined, name?: string) => {
    const trimmed = email?.trim() ?? "";
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    const existing = seen.get(key);
    const label = name?.trim() || existing?.name || input.people[trimmed]?.name || trimmed;
    seen.set(key, { email: trimmed, name: label });
  };
  for (const [email, person] of Object.entries(input.people)) add(email, person.name);
  for (const conversation of input.conversations) {
    for (const email of conversation.participantEmails) add(email, input.people[email]?.name);
  }
  for (const messages of Object.values(input.messages)) {
    for (const message of messages) {
      add(message.from, input.people[message.from]?.name);
      for (const email of message.recipientEmails) add(email, input.people[email]?.name);
    }
  }
  return [...seen.values()];
}

/**
 * A Gmail search hit stays in the list even when the local matcher does not
 * understand the query (`filename:`, `before:`, `OR`, and the rest of Gmail's `q`).
 */
export function includeInSearch(
  hit: MailHit | null,
  conversationID: string,
  remoteIDs: ReadonlySet<string> | null,
): MailHit | null {
  if (hit) return hit;
  if (remoteIDs?.has(conversationID)) return { score: 0, titleIndexes: [] };
  return null;
}

const UUID_QUERY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A pasted local DB id (conversations.id / messages.id in mail.sqlite) as a
 * search query. Returns the normalized UUID, or null for normal text search.
 */
export function uuidSearchQuery(query: string): string | null {
  const trimmed = query.trim();
  return UUID_QUERY.test(trimmed) ? trimmed.toLowerCase() : null;
}

/** Conversation ids a UUID query resolves to locally: the thread itself, or a message's thread. */
export function uuidSearchConversationIDs(
  conversations: readonly Conversation[],
  messages: Record<string, Message[]>,
  query: string,
): string[] {
  const uuid = uuidSearchQuery(query);
  if (!uuid) return [];
  const ids: string[] = [];
  for (const conversation of conversations) {
    if (conversation.id.toLowerCase() === uuid) ids.push(conversation.id);
  }
  if (ids.length > 0) return ids;
  for (const conversation of conversations) {
    if ((messages[conversation.id] ?? []).some((message) => message.id.toLowerCase() === uuid)) {
      ids.push(conversation.id);
    }
  }
  return ids;
}

/** Operator-aware match. An empty trailing operator is ignored when other tokens remain. */
export function mailMatches(
  conversation: Conversation,
  messages: Message[],
  scope: MailSearchScope,
  query: string,
): MailHit | null {
  // A UUID query is an exact local-id lookup, not text search.
  const uuid = uuidSearchQuery(query);
  if (uuid) {
    const hit =
      conversation.id.toLowerCase() === uuid ||
      messages.some((message) => message.id.toLowerCase() === uuid);
    return hit ? { score: 10_000, titleIndexes: [] } : null;
  }
  const around = parseAroundQuery(query);
  if (around) {
    const hay = `${conversation.subject} ${messages.map((message) => message.body).join(" ")}`;
    return aroundMatch(hay, around.left, around.right, around.distance) ? { score: 36, titleIndexes: [] } : null;
  }
  const tokens = tokensForMatch(query);
  if (tokens.length === 0) return null;

  const self = new Set(scope.selfEmails.filter(Boolean));
  const title = conversationTitle(conversation, scope.people, self);
  const preview = messages.map((message) => message.body).join(" ");
  const names = conversation.participantEmails.map((email) => scope.people[email]?.name ?? email).join(" ");
  const hay = `${title} ${preview} ${names} ${conversation.subject} ${conversation.participantEmails.join(" ")}`;

  let score = 0;
  const indexes = new Set<number>();
  for (const token of tokens) {
    if (token.kind === "text") {
      const hit = scoreFields(
        [
          { text: title, weight: 1, highlight: true },
          { text: hay, weight: 0.75 },
        ],
        token.value,
      );
      if (token.negated) {
        if (hit) return null;
        continue;
      }
      if (!hit) return null;
      score += hit.score;
      for (const index of hit.indexes) indexes.add(index);
      continue;
    }
    const matched = operatorMatches(conversation, messages, scope, token.op, token.value);
    if (token.negated ? matched : !matched) return null;
    score += 36;
  }
  return { score, titleIndexes: [...indexes].sort((a, b) => a - b) };
}

function tokensForMatch(query: string): MailQueryToken[] {
  const tokens = tokenizeMailQuery(query);
  if (tokens.length === 0) return [];
  const last = tokens[tokens.length - 1];
  if (last?.kind === "op" && !last.value && tokens.length > 1) return tokens.slice(0, -1);
  return tokens;
}

function operatorMatches(
  conversation: Conversation,
  messages: Message[],
  scope: MailSearchScope,
  op: MailOperator,
  value: string,
): boolean {
  const needle = value.trim().toLowerCase();
  if (!needle) return false;
  if (op === "from") return addressMatch(messages.map((message) => message.from), scope, needle);
  if (op === "to") {
    return addressMatch(
      messages.flatMap((message) => {
        if (message.toEmails && message.toEmails.length > 0) return message.toEmails;
        const ccBcc = new Set([...(message.ccEmails ?? []), ...(message.bccEmails ?? [])].map((e) => e.toLowerCase()));
        return message.recipientEmails.filter((email) => !ccBcc.has(email.toLowerCase()));
      }),
      scope,
      needle,
    );
  }
  if (op === "cc") return addressMatch(messages.flatMap((message) => message.ccEmails ?? []), scope, needle);
  if (op === "bcc") return addressMatch(messages.flatMap((message) => message.bccEmails ?? []), scope, needle);
  if (op === "before" || op === "after" || op === "older_than" || op === "newer_than") {
    // Gmail date operators are per message: a thread matches when any
    // (non-draft) message does, not only when its newest message does.
    const times = messages
      .filter((message) => !message.isDraft)
      .map((message) => Date.parse(message.sentAt))
      .filter((at) => Number.isFinite(at));
    if (times.length === 0) {
      const at = Date.parse(conversation.lastMessageAt);
      if (Number.isFinite(at)) times.push(at);
    }
    if (op === "before" || op === "after") {
      const when = parseSearchDate(needle);
      if (when === null) return false;
      return times.some((at) => (op === "before" ? at < when : at >= when));
    }
    const ageMs = parseSearchAge(needle);
    if (ageMs === null) return false;
    const now = Date.now();
    return times.some((at) => (op === "older_than" ? now - at > ageMs : now - at <= ageMs));
  }
  if (op === "larger" || op === "smaller") {
    const limit = parseSearchSize(needle);
    if (limit === null) return false;
    // Per message, like Gmail's sizeEstimate — not the whole thread summed.
    // Body bytes are approximated from the loaded text (UTF-8 length).
    const sizes = messages.map(
      (message) =>
        new TextEncoder().encode(message.body).length +
        message.attachments.reduce((n, file) => n + (file.byteCount ?? 0), 0),
    );
    if (sizes.length === 0) return false;
    return op === "larger" ? sizes.some((size) => size > limit) : sizes.some((size) => size < limit);
  }
  if (op === "subject") {
    return `${conversation.subject} ${conversation.localTitle ?? ""}`.toLowerCase().includes(needle);
  }
  if (op === "label") {
    const names = (conversation.userLabelIDs ?? []).map((id) => scope.labels.find((label) => label.id === id)?.name ?? "");
    // Gmail label: is a name match, not a substring: label:work must not
    // match "Network". Nested labels match by full path or leaf name, and
    // spaces/hyphens/underscores are interchangeable in Gmail's syntax.
    const norm = (value: string) => value.toLowerCase().replace(/[\s_-]+/g, "-");
    const want = norm(needle);
    return names.some((name) => {
      const full = norm(name);
      const leaf = full.split("/").at(-1) ?? full;
      return full === want || leaf === want;
    });
  }
  if (op === "has") return hasMatch(conversation, messages, needle);
  if (op === "list") return messages.some((message) => listIdMatches(message.listId, needle));
  if (op === "category") {
    const category = normalizeCategory(needle);
    if (!category) return false;
    // Categories only exist in the inbox. Without this, category:primary
    // matched every archived/sent/trashed thread (inboxTab null -> primary).
    if (conversation.mailbox !== "inbox") return false;
    return (conversation.inboxTab ?? "primary") === category;
  }
  if (op === "deliveredto") return messages.some((message) => deliveredToMatches(message.deliveredTo, needle));
  if (op === "rfc822msgid") return messages.some((message) => rfcMessageIdMatches(message.rfcMessageID, needle));
  if (op === "type") {
    const type = fileTypeFromValue(needle);
    return Boolean(type) && messages.some((message) => message.attachments.some((file) => fileTypeOf(file) === type));
  }
  if (op === "filename") return messages.some((message) => message.attachments.some((file) => file.filename.toLowerCase().includes(needle)));
  if (op === "is") return isMatch(conversation, needle, scope.snoozed);
  return inMatch(conversation, scope.snoozed, needle);
}

function addressMatch(emails: string[], scope: MailSearchScope, needle: string): boolean {
  const self = new Set(scope.selfEmails.map((email) => email.toLowerCase()));
  if ((needle === "me" || needle === "myself") && emails.some((email) => self.has(email.toLowerCase()))) return true;
  return emails.some((email) => {
    const person = scope.people[email];
    return `${person?.name ?? ""} ${email}`.toLowerCase().includes(needle);
  });
}

function uniquePrefix(options: readonly string[], needle: string): string | null {
  const hits = options.filter((option) => option.startsWith(needle));
  return hits.length === 1 ? hits[0] : null;
}

function hasMatch(conversation: Conversation, messages: Message[], needle: string): boolean {
  const attachment =
    "attachment".startsWith(needle) || needle === "file" || needle === "files" || "file".startsWith(needle);
  if (attachment) return messages.some((message) => message.attachments.length > 0);
  const id = uniquePrefix(
    HAS_VALUES.map((item) => item.id),
    needle,
  );
  if (id === "drive") return messages.some((message) => htmlHasDrive(messageHtml(message)));
  if (id === "document") return messages.some((message) => htmlHasDocument(messageHtml(message)));
  if (id === "spreadsheet") return messages.some((message) => htmlHasSpreadsheet(messageHtml(message)));
  if (id === "presentation") return messages.some((message) => htmlHasPresentation(messageHtml(message)));
  if (id === "youtube") return messages.some((message) => htmlHasYoutube(messageHtml(message)));
  if (id === "userlabels") return (conversation.userLabelIDs ?? []).length > 0;
  if (id === "nouserlabels") return (conversation.userLabelIDs ?? []).length === 0;
  return false;
}

function isMatch(conversation: Conversation, needle: string, snoozed = false): boolean {
  const id = uniquePrefix(IS_VALUES, needle);
  if (id === "snoozed") return snoozed;
  if (id === "unread") return conversation.unread;
  if (id === "read") return !conversation.unread;
  if (id === "pinned") return Boolean(conversation.pinnedAt);
  if (id === "starred") return Boolean(conversation.starred);
  if (id === "important") return Boolean(conversation.important);
  return false;
}

function inMatch(conversation: Conversation, snoozed: boolean, needle: string): boolean {
  const id = uniquePrefix(IN_VALUES, needle);
  if (!id) return false;
  if (id === "snoozed") return snoozed;
  if (id === "anywhere") return true;
  return conversation.mailbox === id;
}

/** Gmail-style date: 2026/01/31 or 2026-01-31 (local midnight). */
export function parseSearchDate(value: string): number | null {
  const match = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  // Reject rollovers like 2026/02/31 silently becoming March 3.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  const at = date.getTime();
  return Number.isFinite(at) ? at : null;
}

/** Gmail-style age: 30d, 2w, 6m, 1y (also bare days). */
export function parseSearchAge(value: string): number | null {
  const match = /^(\d+)([dwmy])?$/.exec(value.trim().toLowerCase());
  if (!match) return null;
  const n = Number(match[1]);
  const day = 24 * 60 * 60_000;
  switch (match[2] ?? "d") {
    case "d": return n * day;
    case "w": return n * 7 * day;
    case "m": return n * 30 * day;
    case "y": return n * 365 * day;
    default: return null;
  }
}

/** Gmail-style size: 500K, 10M, 1G, or bare bytes. A leading >/< is tolerated. */
export function parseSearchSize(value: string): number | null {
  const match = /^[><]?(\d+(?:\.\d+)?)([kmg])?b?$/.exec(value.trim().toLowerCase());
  if (!match) return null;
  const n = Number(match[1]);
  const mult = match[2] === "g" ? 1e9 : match[2] === "m" ? 1e6 : match[2] === "k" ? 1e3 : 1;
  return n * mult;
}
