/**
 * Query parser for local search (plan §4.1). Understands everything `src/mailSearch.ts` does, plus
 * `"exact phrase"` and `-exclude`. Identifiers (SPOT-2592, INV-10442, plates, email addresses) are
 * phrases automatically so their punctuation can't split them into loose words.
 */
import { parseAroundQuery } from "../../src/mailSearchOps.ts";
import type { PostFilters } from "../protocol.ts";

export type FtsColumn = "subject" | "filename";

export type FtsTerm = {
  text: string;
  /** Synonym expansions matched as an OR group with the term. Free words only. */
  alternatives?: string[];
  /** Quoted by the user, or an identifier. Phrases never trigger the semantic stage. */
  phrase: boolean;
  /** The word still being typed: matched as a prefix. */
  prefix: boolean;
  /** An unquoted identifier (SPOT-2592): also checked literally, so "SPOT 2592" doesn't count. */
  identifier?: boolean;
  column?: FtsColumn;
};

export type MailboxName = "inbox" | "sent" | "drafts" | "archive" | "spam" | "trash";

export type QueryFilters = {
  from: string[];
  to: string[];
  label: string[];
  hasAttachment: boolean;
  fileTypes: string[];
  mailbox: MailboxName[];
  unread: boolean | null;
  /** `in:anywhere`: every mailbox, including trash and spam. */
  anywhere: boolean;
  /** Natural-date bounds on sent_at (ms), from phrases like "last march". */
  sentAfter: number | null;
  sentBefore: number | null;
};

export type ParsedQuery = {
  terms: FtsTerm[];
  excludes: string[];
  filters: QueryFilters;
  postFilters: PostFilters;
  /** Free words for the query embedding (no operators, phrases or identifiers). */
  freeText: string;
  semantic: boolean;
  /** Nothing to search for. */
  empty: boolean;
  /** An operator value nothing can match (is:banana). Returns no hits, like `mailMatches`. */
  impossible: boolean;
};

const IS_VALUES = ["unread", "read", "pinned", "starred", "important", "snoozed"] as const;
const HAS_RENDERER = ["drive", "document", "spreadsheet", "presentation", "youtube", "userlabels", "nouserlabels"] as const;
const CATEGORY_IDS = ["primary", "personal", "social", "promotions", "updates", "forums"] as const;
const IN_VALUES = ["inbox", "sent", "drafts", "archive", "spam", "trash", "snoozed", "anywhere"] as const;
const FILE_TYPES = ["pdf", "image", "doc", "sheet"] as const;
const TYPE_ALIASES: Record<string, (typeof FILE_TYPES)[number]> = {
  pdf: "pdf", pdfs: "pdf", image: "image", images: "image", img: "image", photo: "image", photos: "image",
  doc: "doc", docs: "doc", document: "doc", documents: "doc", word: "doc", sheet: "sheet", sheets: "sheet",
  spreadsheet: "sheet", spreadsheets: "sheet", xls: "sheet", excel: "sheet",
};

type RawToken = { text: string; quoted: boolean; negated: boolean; op?: string; closed: boolean };

/** Split on whitespace, keeping `"quoted runs"` (optionally behind `-` or `op:`) together. */
export function lexQuery(query: string): RawToken[] {
  const tokens: RawToken[] = [];
  let i = 0;
  const n = query.length;
  while (i < n) {
    while (i < n && /\s/.test(query[i]!)) i++;
    if (i >= n) break;
    let negated = false;
    if (query[i] === "-" && i + 1 < n && !/\s/.test(query[i + 1]!)) {
      negated = true;
      i++;
    }
    let op: string | undefined;
    const rest = query.slice(i);
    const opMatch = /^(from|to|cc|bcc|subject|label|has|is|in|type|filename|before|after|older_than|newer_than|larger|smaller|list|category|deliveredto|rfc822msgid):/i.exec(rest);
    if (opMatch) {
      op = opMatch[1]!.toLowerCase();
      i += opMatch[0].length;
    }
    if (query[i] === '"') {
      const end = query.indexOf('"', i + 1);
      const closed = end >= 0;
      const text = query.slice(i + 1, closed ? end : n);
      i = closed ? end + 1 : n;
      tokens.push({ text, quoted: true, negated, op, closed });
      continue;
    }
    let j = i;
    while (j < n && !/\s/.test(query[j]!)) j++;
    tokens.push({ text: query.slice(i, j), quoted: false, negated, op, closed: true });
    i = j;
  }
  return tokens;
}

/** Letters mixed with digits, or alphanumerics joined by - . @ _ / + #. */
export function isIdentifier(word: string): boolean {
  const w = word.trim();
  if (w.length < 3) return false;
  if (/^[\p{L}\p{N}]+([-.@_/+#][\p{L}\p{N}]+)+$/u.test(w)) return true;
  return /\p{L}/u.test(w) && /\p{N}/u.test(w) && /^[\p{L}\p{N}]+$/u.test(w);
}

function hasWordChar(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

function uniquePrefix<T extends string>(options: readonly T[], needle: string): T | null {
  const hits = options.filter((option) => option.startsWith(needle));
  return hits.length === 1 ? hits[0]! : null;
}

function emptyFilters(): QueryFilters {
  return {
    from: [], to: [], label: [], hasAttachment: false, fileTypes: [], mailbox: [],
    unread: null, anywhere: false, sentAfter: null, sentBefore: null,
  };
}

/** Small domain synonym map: free-text terms expand to an OR group. Phrases/identifiers never expand. */
export const SYNONYMS: Record<string, string[]> = {
  invoice: ["bill", "receipt"],
  bill: ["invoice", "receipt"],
  receipt: ["invoice", "bill"],
  meeting: ["call", "sync"],
  call: ["meeting"],
  contract: ["agreement"],
  agreement: ["contract"],
  flight: ["airline", "boarding"],
  hotel: ["lodging", "reservation"],
  salary: ["payroll", "compensation"],
  refund: ["reimbursement"],
  reimbursement: ["refund"],
  password: ["login", "credentials"],
  resume: ["cv"],
};

const MONTHS: Record<string, number> = {
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
  jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
};
const MONTH_RE = Object.keys(MONTHS).join("|");

const OPERATOR_NAMES =
  "from|to|cc|bcc|subject|label|has|is|in|type|filename|before|after|older_than|newer_than|larger|smaller|list|category|deliveredto|rfc822msgid";

/**
 * Mask quoted phrases and operator values so natural-date extraction only
 * sees free text: `"last march"` is a phrase to match, not a date bound,
 * and `subject:"last week"` / `label:last` name literal text. Masked spans
 * become private-use placeholders and are restored verbatim afterwards.
 */
function maskProtectedSpans(query: string): { masked: string; restore: (text: string) => string } {
  const spans: string[] = [];
  let marker = "\uE000";
  while (query.includes(marker)) marker += "\uE000";
  const protectedRe = new RegExp(
    `(^|\\s)(-?(?:(?:${OPERATOR_NAMES}):)?"(?:[^"]*)"?|-?(?:${OPERATOR_NAMES}):[^\\s"]+)`,
    "gi",
  );
  const masked = query.replace(protectedRe, (_match, lead: string, span: string) => {
    spans.push(span);
    return `${lead}${marker}${spans.length - 1}\uE001`;
  });
  const restore = (text: string) =>
    text.replace(new RegExp(`${marker}(\\d+)\\uE001`, "g"), (_match, index: string) => spans[Number(index)] ?? "");
  return { masked, restore };
}

/**
 * Natural-date phrases -> sent_at bounds. Deterministic given `now`.
 * Handles: last week/month/year, last <month>, in <month> <year>,
 * before/after <month> <year>, before/after <month> (most recent such month).
 * Returns the query with the phrase removed. Quoted phrases and operator
 * values are masked first and never extracted.
 */
export function extractNaturalDates(
  query: string,
  now: number,
): { query: string; sentAfter: number | null; sentBefore: number | null } {
  let sentAfter: number | null = null;
  let sentBefore: number | null = null;
  const { masked, restore } = maskProtectedSpans(query);
  let q = ` ${masked} `;
  const day = 86_400_000;
  const rel = new RegExp(`\\blast (week|month|year)\\b`, "i").exec(q);
  if (rel) {
    const span = rel[1]!.toLowerCase() === "week" ? 7 * day : rel[1]!.toLowerCase() === "month" ? 30 * day : 365 * day;
    sentAfter = now - span;
    q = q.replace(rel[0], " ");
  }
  const monthStart = (year: number, month: number) => new Date(year, month, 1).getTime();
  const lastMonth = new RegExp(`\\blast (${MONTH_RE})\\b`, "i").exec(q);
  if (lastMonth) {
    const month = MONTHS[lastMonth[1]!.toLowerCase()]!;
    const d = new Date(now);
    let year = d.getFullYear();
    if (month >= d.getMonth()) year -= 1;
    sentAfter = monthStart(year, month);
    sentBefore = monthStart(year, month + 1);
    q = q.replace(lastMonth[0], " ");
  }
  const inMonth = new RegExp(`\\bin (${MONTH_RE}) (\\d{4})\\b`, "i").exec(q);
  if (inMonth) {
    const month = MONTHS[inMonth[1]!.toLowerCase()]!;
    const year = Number(inMonth[2]);
    sentAfter = monthStart(year, month);
    sentBefore = monthStart(year, month + 1);
    q = q.replace(inMonth[0], " ");
  }
  const bound = new RegExp(`\\b(before|after) (${MONTH_RE})(?: (\\d{4}))?\\b`, "i").exec(q);
  if (bound) {
    const month = MONTHS[bound[2]!.toLowerCase()]!;
    const d = new Date(now);
    let year = bound[3] ? Number(bound[3]) : d.getFullYear();
    if (!bound[3] && month > d.getMonth()) year -= 1;
    const start = monthStart(year, month);
    if (bound[1]!.toLowerCase() === "before") sentBefore = start;
    else sentAfter = monthStart(year, month + 1);
    q = q.replace(bound[0], " ");
  }
  return { query: restore(q.trim().replace(/\s+/g, " ")), sentAfter, sentBefore };
}

export function parseQuery(query: string, now: number = Date.now()): ParsedQuery {
  const result: ParsedQuery = {
    terms: [],
    excludes: [],
    filters: emptyFilters(),
    postFilters: {},
    freeText: "",
    semantic: false,
    empty: true,
    impossible: false,
  };
  const typing = query.length > 0 && !/\s$/.test(query);
  if (parseAroundQuery(query)) {
    result.postFilters.rendererMatch = true;
    result.empty = false;
    return result;
  }
  // Gmail OR / brace groups / parenthesised groups have no local equivalent:
  // treating OR as a literal word union-merged wrong hits ahead of Gmail's
  // exact results. Mark impossible so local search abstains and Gmail answers.
  const unquoted = query.replace(/"[^"]*"/g, " ");
  if (/(^|\s)(OR)(\s|$)/.test(unquoted) || /[{}]/.test(unquoted)) {
    result.impossible = true;
    result.empty = false;
    return result;
  }
  const dated = extractNaturalDates(query, now);
  result.filters.sentAfter = dated.sentAfter;
  result.filters.sentBefore = dated.sentBefore;
  let tokens = lexQuery(dated.query);
  // An empty trailing operator ("from:") is ignored when other tokens remain, like mailMatches.
  const last = tokens[tokens.length - 1];
  if (last && last.op && !last.text && tokens.length > 1) tokens = tokens.slice(0, -1);
  if (tokens.length === 0) return result;

  const free: string[] = [];
  let exactOnly = false;
  tokens.forEach((token, index) => {
    const isLast = index === tokens.length - 1;
    const value = token.text.trim();
    if (token.op) {
      if (!value) {
        result.impossible = true;
        return;
      }
      if (token.negated) {
        // Negated operators used to be dropped, so -from:x matched x. The
        // renderer matcher evaluates every operator negation exactly.
        result.postFilters.rendererMatch = true;
        return;
      }
      applyOperator(result, token.op, value, typing && isLast && !token.quoted, token.quoted);
      return;
    }
    if (!hasWordChar(value)) return;
    if (token.negated) {
      result.excludes.push(value);
      return;
    }
    const identifier = !token.quoted && isIdentifier(value);
    const phrase = token.quoted || identifier;
    const prefix = typing && isLast && (!token.quoted || !token.closed);
    const alternatives = !phrase && !prefix ? SYNONYMS[value.toLowerCase()] : undefined;
    result.terms.push({
      text: value, phrase, prefix,
      ...(identifier ? { identifier: true } : {}),
      ...(alternatives ? { alternatives } : {}),
    });
    if (phrase) exactOnly = true;
    else free.push(value);
  });

  result.freeText = free.join(" ");
  const freeChars = free.join("").length;
  result.semantic = !exactOnly && !result.impossible && (free.length >= 2 || freeChars >= 4);
  const f = result.filters;
  result.empty =
    result.terms.length === 0 &&
    result.excludes.length === 0 &&
    f.from.length === 0 &&
    f.to.length === 0 &&
    f.label.length === 0 &&
    !f.hasAttachment &&
    f.fileTypes.length === 0 &&
    f.mailbox.length === 0 &&
    f.unread === null &&
    f.sentAfter === null &&
    f.sentBefore === null &&
    !f.anywhere &&
    !result.postFilters.pinned &&
    !result.postFilters.snoozed &&
    !result.postFilters.rendererMatch;
  return result;
}

function applyOperator(result: ParsedQuery, op: string, rawValue: string, prefix: boolean, quoted: boolean): void {
  const value = rawValue.toLowerCase();
  const f = result.filters;
  switch (op) {
    case "from":
      f.from.push(value);
      return;
    case "to":
      f.to.push(value);
      return;
    case "label":
      f.label.push(value);
      return;
    case "subject":
    case "filename":
      if (!hasWordChar(value)) return;
      result.terms.push({ text: rawValue, phrase: quoted || isIdentifier(rawValue), prefix, column: op });
      return;
    case "has": {
      if ("attachment".startsWith(value) || value === "file" || value === "files" || "file".startsWith(value)) {
        f.hasAttachment = true;
        return;
      }
      const gmailHas = uniquePrefix(HAS_RENDERER, value);
      if (gmailHas) {
        result.postFilters.rendererMatch = true;
        return;
      }
      const type = TYPE_ALIASES[value];
      if (type) {
        f.hasAttachment = true;
        f.fileTypes.push(type);
        return;
      }
      result.impossible = true;
      return;
    }
    case "type": {
      const type = TYPE_ALIASES[value] ?? uniquePrefix(FILE_TYPES, value);
      if (!type) {
        result.impossible = true;
        return;
      }
      f.hasAttachment = true;
      f.fileTypes.push(type);
      return;
    }
    case "is": {
      const id = uniquePrefix(IS_VALUES, value);
      if (id === "unread") f.unread = true;
      else if (id === "read") f.unread = false;
      else if (id === "pinned") result.postFilters.pinned = true;
      else if (id === "snoozed") result.postFilters.snoozed = true;
      else if (id === "starred" || id === "important") result.postFilters.rendererMatch = true;
      else result.impossible = true;
      return;
    }
    case "in": {
      const id = uniquePrefix(IN_VALUES, value);
      if (id === "snoozed") result.postFilters.snoozed = true;
      else if (id === "anywhere") f.anywhere = true;
      else if (id) f.mailbox.push(id);
      else result.impossible = true;
      return;
    }
    case "list":
    case "deliveredto":
    case "rfc822msgid":
    // FTS docs carry no Cc/Bcc, per-message date, or size columns the query
    // layer can filter on; the renderer matcher evaluates these exactly
    // instead of the operator text being searched literally.
    case "cc":
    case "bcc":
    case "before":
    case "after":
    case "older_than":
    case "newer_than":
    case "larger":
    case "smaller":
      result.postFilters.rendererMatch = true;
      return;
    case "category": {
      const id = uniquePrefix(CATEGORY_IDS, value);
      if (!id) {
        result.impossible = true;
        return;
      }
      result.postFilters.rendererMatch = true;
      return;
    }
  }
}
