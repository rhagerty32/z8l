import { useSyncExternalStore } from "react";
import { editorPlainText } from "./editorSettings";
import type { GmailLabel, Person } from "./types";

export const SLASH_RESERVED = new Set(["quote", "unquote", "solo", "all", "label", "draft"]);

const SNIPPET_KEY = "z8l-slash-snippets";

export type SlashLabel = GmailLabel;

export type SlashSnippet = {
  id: string;
  trigger: string;
  html: string;
};

export type SnippetMergeContext = {
  recipient?: Person | null;
  sender?: Person | null;
  subject?: string;
};

export type SlashPayload =
  | { kind: "quoteLast" }
  | { kind: "quote"; email: string }
  | { kind: "unquote" }
  | { kind: "solo"; person: Person }
  | { kind: "all" }
  | { kind: "label"; label: SlashLabel }
  | { kind: "snippet"; html: string }
  | { kind: "draftReply" };

export type SlashMenuItem = {
  id: string;
  title: string;
  subtitle: string;
  icon: "quote" | "unquote" | "solo" | "all" | "label" | "draft" | "snippet" | "plus";
  payload: SlashPayload;
};

export const SNIPPET_INSERT_TOKENS: { label: string; token: string }[] = [
  { label: "First name", token: "First Name" },
  { label: "Last name", token: "Last Name" },
  { label: "Name", token: "Name" },
  { label: "Email", token: "Email" },
  { label: "Title", token: "Title" },
  { label: "Company", token: "Company" },
  { label: "Phone", token: "Phone" },
  { label: "Me first", token: "Me First Name" },
  { label: "Me last", token: "Me Last Name" },
  { label: "Subject", token: "Subject" },
];

const emptyPerson = (): Person => ({
  name: "",
  email: "",
  initials: "?",
  color: "gray",
});

export function normalizedTrigger(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const dropped = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed;
  return dropped.replace(/[^a-z0-9-]/g, "");
}

export function snippetSlash(snippet: SlashSnippet): string {
  return `/${snippet.trigger}`;
}

function loadSnippets(): SlashSnippet[] {
  try {
    const raw = localStorage.getItem(SNIPPET_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SlashSnippet[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.id === "string" && typeof item.trigger === "string")
      .map((item) => ({
        id: item.id,
        trigger: normalizedTrigger(item.trigger),
        html: typeof item.html === "string" ? item.html : "",
      }))
      .filter((item) => item.trigger.length > 0);
  } catch {
    return [];
  }
}

let snippets: SlashSnippet[] = loadSnippets();
const listeners = new Set<() => void>();

function emitSnippets() {
  for (const listener of listeners) listener();
}

function persistSnippets() {
  localStorage.setItem(SNIPPET_KEY, JSON.stringify(snippets));
  emitSnippets();
}

export function subscribeSlashSnippets(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSlashSnippets() {
  return snippets;
}

export function upsertSlashSnippet(snippet: SlashSnippet) {
  const trigger = normalizedTrigger(snippet.trigger);
  if (!trigger || SLASH_RESERVED.has(trigger)) return { ok: false as const, note: `/${trigger || snippet.trigger} is a built-in command.` };
  const other = snippets.find((item) => item.trigger === trigger && item.id !== snippet.id);
  if (other) return { ok: false as const, note: `${snippetSlash(other)} already exists.` };
  const next: SlashSnippet = { id: snippet.id, trigger, html: snippet.html };
  const index = snippets.findIndex((item) => item.id === snippet.id);
  snippets = index >= 0 ? snippets.map((item) => (item.id === snippet.id ? next : item)) : [...snippets, next];
  persistSnippets();
  return { ok: true as const, snippet: next };
}

export function removeSlashSnippet(id: string) {
  snippets = snippets.filter((item) => item.id !== id);
  persistSnippets();
}

export function useSlashSnippets() {
  return useSyncExternalStore(subscribeSlashSnippets, getSlashSnippets, getSlashSnippets);
}

export function htmlToPreview(html: string, max = 48): string {
  const text = editorPlainText(html).replace(/\s+/g, " ").trim();
  if (!text) return "Empty snippet";
  if (text.length <= max) return text;
  return `${text.slice(0, max - 3)}…`;
}

export function slashQuery(text: string, caret: number): { query: string; start: number; end: number } | null {
  if (caret < 0 || caret > text.length) return null;
  const before = text.slice(0, caret);
  const start = slashStart(before);
  if (start == null) return null;
  return { query: before.slice(start + 1), start, end: caret };
}

function slashStart(before: string): number | null {
  for (let i = before.length - 1; i >= 0; i--) {
    const ch = before[i];
    if (ch === "\n") return null;
    if (ch === "/") {
      if (i === 0) return 0;
      const prev = before[i - 1] ?? "";
      if (/\s/.test(prev)) return i;
      return null;
    }
  }
  return null;
}

function parseQuery(query: string): { token: string; rest: string } {
  const trimmed = query.trim();
  const space = trimmed.search(/\s/);
  if (space < 0) return { token: trimmed.toLowerCase(), rest: "" };
  return {
    token: trimmed.slice(0, space).toLowerCase(),
    rest: trimmed.slice(space + 1).trim(),
  };
}

function stripAt(query: string): string {
  const trimmed = query.trim();
  return trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
}

export function mentionLabel(person: Person): string {
  const name = person.name.trim();
  if (!name || name.includes("@")) return person.email;
  return name;
}

function looksLikeEmail(query: string): boolean {
  const parts = query.split("@");
  return parts.length === 2 && Boolean(parts[0]) && (parts[1] ?? "").includes(".");
}

function tokenRank(token: string, name: string, email: string): number | null {
  if (email === token) return 0;
  if (name === token) return 1;
  if (email.startsWith(token)) return 2;
  if (name.startsWith(token)) return 3;
  if (name.split(/\s+/).some((part) => part.startsWith(token))) return 4;
  if (email.includes(token)) return 5;
  if (name.includes(token)) return 6;
  return null;
}

export function mentionMatches(query: string, people: Person[], excluding: Set<string> = new Set()): Person[] {
  const skipped = new Set([...excluding].map((email) => email.toLowerCase()));
  const candidates = people.filter((person) => !skipped.has(person.email.toLowerCase()));
  const q = query.trim().toLowerCase();
  let ranked: Person[];
  if (!q) {
    ranked = [...candidates].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })).slice(0, 8);
  } else {
    const tokens = q.split(/\s+/).filter(Boolean);
    ranked = candidates
      .flatMap((person) => {
        let worst = 0;
        for (const token of tokens) {
          const score = tokenRank(token, person.name.toLowerCase(), person.email.toLowerCase());
          if (score == null) return [];
          worst = Math.max(worst, score);
        }
        return [{ score: worst, person }];
      })
      .sort((a, b) => {
        if (a.score !== b.score) return a.score - b.score;
        return a.person.name.localeCompare(b.person.name, undefined, { sensitivity: "base" });
      })
      .slice(0, 8)
      .map((item) => item.person);
  }
  const key = query.trim().toLowerCase();
  if (looksLikeEmail(query.trim()) && !ranked.some((person) => person.email.toLowerCase() === key)) {
    ranked.unshift({
      name: key,
      email: key,
      initials: (key[0] ?? "?").toUpperCase(),
      color: "gray",
    });
  }
  return ranked;
}

function builtinTokens(quoteAvailable: boolean, draftReplyAvailable: boolean): string[] {
  const tokens = ["unquote", "solo", "all", "label"];
  if (quoteAvailable) tokens.unshift("quote");
  if (draftReplyAvailable) tokens.push("draft");
  return tokens;
}

const unquoteItem: SlashMenuItem = {
  id: "unquote",
  title: "/unquote",
  subtitle: "Strip quoted blocks from this draft",
  icon: "unquote",
  payload: { kind: "unquote" },
};

const allItem: SlashMenuItem = {
  id: "all",
  title: "/all",
  subtitle: "Reply to everyone — undo /solo",
  icon: "all",
  payload: { kind: "all" },
};

const draftItem: SlashMenuItem = {
  id: "draft",
  title: "/draft",
  subtitle: "Write a reply with Apple Intelligence",
  icon: "draft",
  payload: { kind: "draftReply" },
};

function quoteItems(query: string, people: Person[]): SlashMenuItem[] {
  const items: SlashMenuItem[] = [];
  if (!query) {
    items.push({
      id: "quote-last",
      title: "/quote",
      subtitle: "Last inbound message",
      icon: "quote",
      payload: { kind: "quoteLast" },
    });
  }
  for (const person of mentionMatches(stripAt(query), people)) {
    items.push({
      id: `quote-${person.email}`,
      title: `/quote ${mentionLabel(person)}`,
      subtitle: person.email,
      icon: "quote",
      payload: { kind: "quote", email: person.email },
    });
  }
  return items;
}

function soloItems(query: string, people: Person[]): SlashMenuItem[] {
  return mentionMatches(stripAt(query), people).map((person) => ({
    id: `solo-${person.email}`,
    title: `/solo ${mentionLabel(person)}`,
    subtitle: `To ${person.email} only`,
    icon: "solo" as const,
    payload: { kind: "solo" as const, person },
  }));
}

function labelItems(query: string, labels: SlashLabel[]): SlashMenuItem[] {
  const q = query.trim();
  const key = q.toLowerCase();
  const matches = labels.filter((label) => !key || label.name.toLowerCase().includes(key));
  const items: SlashMenuItem[] = matches.slice(0, 7).map((label) => ({
    id: `label-${label.id || label.name}`,
    title: `/label ${label.name}`,
    subtitle: "Apply on send",
    icon: "label",
    payload: { kind: "label", label },
  }));
  if (q && !matches.some((label) => label.name.toLowerCase() === key)) {
    items.unshift({
      id: `label-new-${key}`,
      title: `/label ${q}`,
      subtitle: "Create this Gmail label and apply on send",
      icon: "plus",
      payload: { kind: "label", label: { id: "", name: q, type: "user" } },
    });
  }
  return items;
}

function snippetItems(token: string, rest: string, list: SlashSnippet[]): SlashMenuItem[] {
  if (rest) return [];
  return list.flatMap((snippet) => {
    if (SLASH_RESERVED.has(snippet.trigger)) return [];
    if (token && !snippet.trigger.startsWith(token)) return [];
    return [
      {
        id: `snippet-${snippet.id}`,
        title: snippetSlash(snippet),
        subtitle: htmlToPreview(snippet.html),
        icon: "snippet" as const,
        payload: { kind: "snippet" as const, html: snippet.html },
      },
    ];
  });
}

function dedupe(items: SlashMenuItem[]): SlashMenuItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

export function slashMenuItems(input: {
  query: string;
  people: Person[];
  labels: SlashLabel[];
  snippets: SlashSnippet[];
  quoteAvailable: boolean;
  draftReplyAvailable: boolean;
}): SlashMenuItem[] {
  const parsed = parseQuery(input.query);
  const items: SlashMenuItem[] = [];
  const builtins = builtinTokens(input.quoteAvailable, input.draftReplyAvailable);
  const matching = builtins.filter(
    (token) => !parsed.token || token.startsWith(parsed.token) || parsed.token.startsWith(token),
  );
  const focused = matching.length === 1 ? matching[0] : matching.find((token) => token === parsed.token);

  if (focused && (matching.length === 1 || parsed.token === focused)) {
    switch (focused) {
      case "quote":
        if (input.quoteAvailable) items.push(...quoteItems(parsed.rest, input.people));
        break;
      case "solo":
        items.push(...soloItems(parsed.rest, input.people));
        break;
      case "label":
        items.push(...labelItems(parsed.rest, input.labels));
        break;
      case "unquote":
        items.push(unquoteItem);
        break;
      case "all":
        items.push(allItem);
        break;
      case "draft":
        if (input.draftReplyAvailable) items.push(draftItem);
        break;
      default:
        break;
    }
    if (items.length > 0) {
      items.push(...snippetItems(parsed.token, parsed.rest, input.snippets));
      return dedupe(items).slice(0, 8);
    }
  }

  for (const token of matching) {
    if (parsed.rest) continue;
    switch (token) {
      case "quote":
        if (input.quoteAvailable) {
          items.push({
            id: "quote",
            title: "/quote",
            subtitle: "Quote someone’s last message",
            icon: "quote",
            payload: { kind: "quoteLast" },
          });
        }
        break;
      case "unquote":
        items.push(unquoteItem);
        break;
      case "solo":
        items.push({
          id: "solo",
          title: "/solo",
          subtitle: "Type a name — reply only to that person",
          icon: "solo",
          payload: { kind: "solo", person: emptyPerson() },
        });
        break;
      case "all":
        items.push(allItem);
        break;
      case "draft":
        if (input.draftReplyAvailable) items.push(draftItem);
        break;
      case "label":
        items.push({
          id: "label",
          title: "/label",
          subtitle: "Type a label to apply on send",
          icon: "label",
          payload: { kind: "label", label: { id: "", name: "", type: "user" } },
        });
        break;
      default:
        break;
    }
  }
  items.push(...snippetItems(parsed.token, parsed.rest, input.snippets));
  return dedupe(items).slice(0, 8);
}

export function canCommitSlash(item: SlashMenuItem): boolean {
  if (item.payload.kind === "solo") return item.payload.person.email.includes("@");
  if (item.payload.kind === "label") return Boolean(item.payload.label.name.trim());
  return true;
}

function prettyName(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  const letters = [...trimmed].filter((ch) => /\p{L}/u.test(ch));
  const allLower = letters.length > 0 && letters.every((ch) => ch === ch.toLowerCase());
  const allUpper = letters.length > 0 && letters.every((ch) => ch === ch.toUpperCase());
  if (allLower || allUpper) return trimmed[0]!.toUpperCase() + trimmed.slice(1).toLowerCase();
  return trimmed;
}

export function mergedNameParts(person: Person): { first: string | null; last: string | null } {
  const trimmed = person.name.trim();
  const local = person.email.split("@")[0] ?? "";
  if (!trimmed || trimmed.includes("@")) return { first: null, last: null };
  if (trimmed.toLowerCase() === local.toLowerCase()) return { first: null, last: null };
  const compact = (value: string) => value.replace(/[.\s_-]/g, "");
  if (compact(trimmed).toLowerCase() === compact(local).toLowerCase()) return { first: null, last: null };
  if (trimmed.includes(".") && !trimmed.includes(" ")) return { first: null, last: null };
  const parts = trimmed.split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (!first) return { first: null, last: null };
  if (parts.length === 1) return { first: prettyName(first), last: null };
  return { first: prettyName(first), last: prettyName(parts.slice(1).join(" ")) };
}

function nonEmpty(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed : null;
}

function fieldOf(key: string, person: Person | null | undefined): string | null {
  if (!person) return null;
  const names = mergedNameParts(person);
  switch (key) {
    case "first_name":
    case "firstname":
    case "first":
    case "fname":
      return names.first;
    case "last_name":
    case "lastname":
    case "last":
    case "lname":
      return names.last;
    case "name":
    case "full_name":
    case "fullname":
      if (names.first && names.last) return `${names.first} ${names.last}`;
      return names.first;
    case "email": {
      const email = person.email.trim();
      return email.includes("@") ? email : null;
    }
    case "title":
    case "job":
    case "job_title":
      return nonEmpty(person.title);
    case "company":
    case "org":
    case "organization":
      return nonEmpty(person.company);
    case "phone":
    case "tel":
      return nonEmpty(person.phone);
    case "website":
    case "url":
    case "web":
      return nonEmpty(person.website);
    case "address":
      return nonEmpty(person.address);
    case "initials":
      return nonEmpty(person.initials);
    default:
      return null;
  }
}

function normalizeMergeKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/ /g, "_").replace(/-/g, "_");
}

function mergeValue(rawKey: string, context: SnippetMergeContext): string | null {
  const key = normalizeMergeKey(rawKey);
  if (key.startsWith("me.")) return fieldOf(key.slice(3), context.sender);
  if (key.startsWith("me_")) return fieldOf(key.slice(3), context.sender);
  if (key === "subject") return nonEmpty(context.subject);
  return fieldOf(key, context.recipient);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function expandSnippet(html: string, context: SnippetMergeContext): string {
  return html.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (full, rawKey: string) => {
    const value = mergeValue(rawKey, context);
    if (value) return escapeHtml(value);
    return `<span class="slash-merge-missing">${full}</span>`;
  });
}

export function quoteAsHtml(source: string): string {
  const trimmed = source.trim();
  if (!trimmed) return "";
  if (/<\/?[a-zA-Z][^>]*>/.test(trimmed)) {
    return `<blockquote class="slash-quote">${trimmed}</blockquote>`;
  }
  const inner = escapeHtml(trimmed).replace(/\n/g, "<br>");
  return `<blockquote class="slash-quote">${inner}</blockquote>`;
}

export function stripQuoteBlocks(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const node of [...doc.body.querySelectorAll("blockquote")]) {
    node.remove();
  }
  return doc.body.innerHTML;
}

export function caretTextOffset(root: HTMLElement, node: Node, offset: number): number {
  if (node === root) {
    let n = 0;
    for (let i = 0; i < offset && i < root.childNodes.length; i++) {
      n += root.childNodes[i]?.textContent?.length ?? 0;
    }
    return n;
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    const child = node.childNodes[offset] ?? null;
    if (child) return caretTextOffset(root, child, 0);
    return caretTextOffset(root, node, 0) + (node.textContent?.length ?? 0);
  }
  let n = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let current: Node | null;
  while ((current = walker.nextNode())) {
    if (current === node) return n + offset;
    n += (current as Text).data.length;
  }
  return root.textContent?.length ?? 0;
}

export function rangeFromTextOffsets(root: HTMLElement, start: number, end: number): Range | null {
  const range = document.createRange();
  let n = 0;
  let started = false;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let current: Node | null;
  while ((current = walker.nextNode())) {
    const text = current as Text;
    const len = text.data.length;
    if (!started && start <= n + len) {
      range.setStart(text, Math.min(len, Math.max(0, start - n)));
      started = true;
    }
    if (started && end <= n + len) {
      range.setEnd(text, Math.min(len, Math.max(0, end - n)));
      return range;
    }
    n += len;
  }
  if (started) {
    range.setEnd(root, root.childNodes.length);
    return range;
  }
  return null;
}

export function slashQueryAtCaret(root: HTMLElement): ReturnType<typeof slashQuery> {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const sel = selection.getRangeAt(0);
  if (!sel.collapsed || !root.contains(sel.commonAncestorContainer)) return null;
  const caret = caretTextOffset(root, sel.startContainer, sel.startOffset);
  return slashQuery(root.textContent ?? "", caret);
}

/**
 * Renderer-only until Gmail send is wired (separate owner).
 * Slash does not call Gmail send or label APIs.
 *
 * When real send is implemented:
 * 1. Read `pendingLabelsByThread[conversationID]` — `pendingLabelIDs()` for
 *    known ids; labels with empty `id` are name-only (create/lookup later).
 * 2. Read `replyToEmailsByThread[conversationID]`. If set (after `/solo`),
 *    use it as To. If unset, reply-all: participants except self. `/all`
 *    writes that reply-all list so it undoes `/solo`.
 * 3. Clear both maps for the thread after a successful send.
 *
 * Dummy `sendReply` already uses the reply-to override on the local message
 * and clears both maps. It does not persist labels.
 */
export function recipientsForSend(opts: {
  participantEmails: string[];
  selfEmail: string | undefined;
  replyToEmails: string[] | undefined;
}): string[] {
  const self = opts.selfEmail?.toLowerCase();
  if (opts.replyToEmails) {
    return opts.replyToEmails.map((email) => email.trim().toLowerCase()).filter(Boolean);
  }
  return opts.participantEmails.filter((email) => email.toLowerCase() !== self);
}

export function pendingLabelIDs(labels: SlashLabel[]): string[] {
  return labels.map((label) => label.id).filter((id) => id.length > 0);
}
