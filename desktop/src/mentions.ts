import { initialsFrom } from "./person.ts";
import { rankedPeople } from "./recipientRank.ts";
import type { Person } from "./types.ts";

export const MENTION_CLASS = "z8l-mention";

export type MentionLanes = {
  to: string[];
  cc: string[];
  bcc: string[];
};

const QUERY_LIMIT = 80;

function mentionLabel(person: Person): string {
  const name = person.name.trim();
  if (!name || name.includes("@")) return person.email;
  return name;
}

function clampCaretOffset(node: Node, offset: number): number {
  const max = node.nodeType === Node.TEXT_NODE ? (node as Text).data.length : node.childNodes.length;
  return Math.max(0, Math.min(offset, max));
}

function caretTextOffset(root: HTMLElement, node: Node, offset: number): number {
  if (node !== root && (node === node.parentNode || !root.contains(node))) return 0;
  try {
    const range = document.createRange();
    range.setStart(root, 0);
    range.setEnd(node, clampCaretOffset(node, offset));
    return range.toString().length;
  } catch {
    return root.textContent?.length ?? 0;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isBoundary(ch: string | undefined): boolean {
  if (ch == null) return true;
  return /[\s([{"'“‘]/.test(ch);
}

/** The `@query` token that ends at the caret. A mid-word address such as `ryan@z8l.app` is not a mention. */
export function mentionQuery(text: string, caret: number): { query: string; start: number; end: number } | null {
  if (caret < 0 || caret > text.length) return null;
  const before = text.slice(0, caret);
  let at = -1;
  for (let i = before.length - 1; i >= 0; i--) {
    const ch = before[i] ?? "";
    if (ch === "\n" || /\s/.test(ch)) break;
    if (ch === "@") {
      if (isBoundary(before[i - 1])) at = i;
      break;
    }
  }
  if (at < 0) return null;
  const query = before.slice(at + 1);
  if (query.length > QUERY_LIMIT || /\s/.test(query)) return null;
  return { query, start: at, end: caret };
}

/** The open `@` token in the composer, when the caret is collapsed and not inside code. */
export function mentionQueryAtCaret(root: HTMLElement): ReturnType<typeof mentionQuery> {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const sel = selection.getRangeAt(0);
  if (!sel.collapsed || !root.contains(sel.commonAncestorContainer)) return null;
  let node: Node | null = sel.startContainer;
  while (node && node !== root) {
    if (node instanceof HTMLElement) {
      const tag = node.tagName;
      if (tag === "PRE" || tag === "CODE" || node.classList.contains(MENTION_CLASS)) return null;
    }
    node = node.parentNode;
  }
  const caret = caretTextOffset(root, sel.startContainer, sel.startOffset);
  return mentionQuery(root.textContent ?? "", caret);
}

function looksLikeEmail(query: string): boolean {
  const parts = query.trim().split("@");
  return parts.length === 2 && Boolean(parts[0]) && (parts[1] ?? "").includes(".");
}

function emailPerson(email: string): Person {
  const key = email.trim().toLowerCase();
  return {
    name: key,
    email: key,
    initials: initialsFrom(key.split("@")[0] ?? key),
    color: "gray",
  };
}

/** People for the @ menu. A typed address is included when it is not already in the book. */
export function mentionChoices(query: string, people: Person[], excluding: Set<string> = new Set()): Person[] {
  const ranked = rankedPeople(query, people, excluding);
  const typed = query.trim().toLowerCase();
  if (!looksLikeEmail(typed)) return ranked;
  if ([...excluding].some((email) => email.toLowerCase() === typed)) return ranked;
  if (ranked.some((person) => person.email.toLowerCase() === typed)) return ranked;
  return [emailPerson(typed), ...ranked].slice(0, 8);
}

/** The chip the composer inserts. The sent message keeps the mailto link. */
export function mentionChipHtml(person: Person, addedCc = false): string {
  const email = person.email.trim();
  const label = escapeHtml(mentionLabel(person));
  const href = escapeHtml(`mailto:${email}`);
  const data = escapeHtml(email);
  const cc = addedCc ? ` data-mention-cc="1"` : "";
  return `<a class="${MENTION_CLASS}" contenteditable="false" spellcheck="false" href="${href}" data-mention="${data}"${cc}>${label}</a> `;
}

type MentionStamp = { email: string; addedCc: boolean };

function mentionStamps(html: string): MentionStamp[] {
  if (!html || typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out: MentionStamp[] = [];
  for (const link of doc.querySelectorAll(`a.${MENTION_CLASS}`)) {
    const email = mentionAddress(link).trim().toLowerCase();
    if (!email.includes("@")) continue;
    out.push({ email, addedCc: link.getAttribute("data-mention-cc") === "1" });
  }
  return out;
}

/**
 * Cc follows @ names that added someone.
 * Deleting the last such name removes that address from Cc.
 * A name that did not add the address leaves Cc alone.
 * Putting the name back, as with undo, adds the address again.
 */
export function ccAfterMentionEdit(book: MentionLanes, beforeHtml: string, afterHtml: string): MentionLanes {
  const before = mentionStamps(beforeHtml);
  const after = mentionStamps(afterHtml);
  const beforeEmails = new Set(before.map((stamp) => stamp.email));
  const afterEmails = new Set(after.map((stamp) => stamp.email));
  let next = book;
  for (const stamp of before) {
    if (!stamp.addedCc || afterEmails.has(stamp.email)) continue;
    const cc = next.cc.filter((email) => email.trim().toLowerCase() !== stamp.email);
    if (cc.length !== next.cc.length) next = { ...next, cc };
  }
  for (const stamp of after) {
    if (!stamp.addedCc || beforeEmails.has(stamp.email)) continue;
    next = addressBookWithMention(next, stamp.email);
  }
  if (next === book) return book;
  if (
    next.to === book.to &&
    next.bcc === book.bcc &&
    next.cc.length === book.cc.length &&
    next.cc.every((email, index) => email === book.cc[index])
  ) {
    return book;
  }
  return next;
}

/** Add the address to Cc when it is not already in To, Cc, or Bcc. */
export function addressBookWithMention(book: MentionLanes, email: string): MentionLanes {
  const key = email.trim().toLowerCase();
  if (!key.includes("@")) return book;
  const has = (list: string[]) => list.some((item) => item.trim().toLowerCase() === key);
  if (has(book.to) || has(book.cc) || has(book.bcc)) return book;
  return { to: book.to, cc: [...book.cc, key], bcc: book.bcc };
}

export function mentionAddress(el: Element): string {
  const data = el.getAttribute("data-mention")?.trim() ?? "";
  if (data.includes("@")) return data;
  const href = el.getAttribute("href") ?? "";
  const raw = href.replace(/^mailto:/i, "").split("?")[0] ?? "";
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

export function isMentionLink(el: Element): boolean {
  return el.tagName === "A" && el.classList.contains(MENTION_CLASS);
}

/** Drop editor-only attributes. The mailto link and the chip class stay. */
export function settleMentionLinks(root: ParentNode) {
  for (const link of root.querySelectorAll(`a.${MENTION_CLASS}`)) {
    link.removeAttribute("contenteditable");
    link.removeAttribute("spellcheck");
    link.removeAttribute("data-mention-cc");
    const email = mentionAddress(link);
    if (email.includes("@")) {
      link.setAttribute("href", `mailto:${email}`);
      link.setAttribute("data-mention", email);
    }
  }
}

function isMention(node: Node | null): node is HTMLElement {
  return node instanceof HTMLElement && node.classList.contains(MENTION_CLASS);
}

function skipEmpty(node: Node | null, dir: "prev" | "next"): Node | null {
  let current = node;
  while (current && current.nodeType === Node.TEXT_NODE && !(current.textContent ?? "").length) {
    current = dir === "prev" ? current.previousSibling : current.nextSibling;
  }
  return current;
}

function oneSpace(value: string): boolean {
  return value.replace(/\u00a0/g, " ") === " ";
}

/** The mention a Backspace should remove, including the single space typed after the chip. */
function mentionBehind(range: Range): { mention: HTMLElement; space: Text | null } | null {
  const node = range.startContainer;
  const offset = range.startOffset;
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? "";
    const before = text.slice(0, offset);
    if (before.length > 0) {
      if (!oneSpace(before)) return null;
      const prev = skipEmpty(node.previousSibling, "prev");
      if (!isMention(prev)) return null;
      return { mention: prev, space: node as Text };
    }
    const prev = skipEmpty(node.previousSibling, "prev");
    if (isMention(prev)) return { mention: prev, space: null };
    if (prev?.nodeType === Node.TEXT_NODE && oneSpace(prev.textContent ?? "")) {
      const earlier = skipEmpty(prev.previousSibling, "prev");
      if (isMention(earlier)) return { mention: earlier, space: prev as Text };
    }
    return null;
  }
  const prev = skipEmpty(node.childNodes[offset - 1] ?? null, "prev");
  if (isMention(prev)) return { mention: prev, space: null };
  if (prev?.nodeType === Node.TEXT_NODE && oneSpace(prev.textContent ?? "")) {
    const earlier = skipEmpty(prev.previousSibling, "prev");
    if (isMention(earlier)) return { mention: earlier, space: prev as Text };
  }
  return null;
}

function placeCaret(parent: Node, offset: number) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.setStart(parent, Math.max(0, Math.min(offset, parent.childNodes.length)));
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Remove the chip beside the caret. Backspace also removes the space that follows the chip. */
export function removeMentionBesideCaret(root: HTMLElement, dir: "back" | "forward"): boolean {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return false;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return false;

  if (dir === "back") {
    const hit = mentionBehind(range);
    if (!hit || !root.contains(hit.mention)) return false;
    const parent = hit.mention.parentNode;
    if (!parent) return false;
    const index = Array.prototype.indexOf.call(parent.childNodes, hit.mention);
    if (hit.space) {
      const text = hit.space;
      if (text === range.startContainer) text.deleteData(0, range.startOffset);
      else text.remove();
    }
    hit.mention.remove();
    if (range.startContainer.nodeType === Node.TEXT_NODE && range.startContainer.parentNode) {
      const text = range.startContainer as Text;
      const caret = document.createRange();
      caret.setStart(text, 0);
      caret.collapse(true);
      selection.removeAllRanges();
      selection.addRange(caret);
      return true;
    }
    placeCaret(parent, Math.max(0, index));
    return true;
  }

  const node = range.startContainer;
  const next =
    node.nodeType === Node.TEXT_NODE
      ? range.startOffset < (node.textContent ?? "").length
        ? null
        : skipEmpty(node.nextSibling, "next")
      : skipEmpty(node.childNodes[range.startOffset] ?? null, "next");
  if (!isMention(next) || !root.contains(next)) return false;
  const parent = next.parentNode;
  if (!parent) return false;
  const index = Array.prototype.indexOf.call(parent.childNodes, next);
  next.remove();
  placeCaret(parent, Math.max(0, index));
  return true;
}
