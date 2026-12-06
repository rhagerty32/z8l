import { editorPlainText } from "./editorSettings";
import { emailHtmlForBubble, looksLikeHtml } from "./emailHtml";
import { peelEmail } from "./emailPeel";
import { decodeHtmlEntities } from "./htmlEntities.ts";
import { splitHighlight } from "./searchHighlight";
import type { Message } from "./types";

export type ThreadFindField = "body" | "quoted" | "signature";

export type ThreadFindHit = {
  messageID: string;
  field: ThreadFindField;
  occurrence: number;
};

export type WorkspaceFindHit = ThreadFindHit & { conversationID: string };

export function findHits(messages: Message[], query: string): ThreadFindHit[] {
  const needle = query.trim();
  if (!needle) return [];
  const result: ThreadFindHit[] = [];
  for (const message of messages) {
    const body = bodyText(message);
    const bodyRanges = rangesOf(needle, body);
    for (let occurrence = 0; occurrence < bodyRanges.length; occurrence++) {
      result.push({ messageID: message.id, field: "body", occurrence });
    }
    const quoted = quotedText(message);
    const quotedRanges = rangesOf(needle, quoted);
    for (let occurrence = 0; occurrence < quotedRanges.length; occurrence++) {
      result.push({ messageID: message.id, field: "quoted", occurrence });
    }
    const signature = (message.signatureBody ?? "").trim();
    const signatureRanges = rangesOf(needle, signature);
    for (let occurrence = 0; occurrence < signatureRanges.length; occurrence++) {
      result.push({ messageID: message.id, field: "signature", occurrence });
    }
  }
  return result;
}

export function findHitsInThreads(
  threads: { conversationID: string; messages: Message[] }[],
  query: string,
): WorkspaceFindHit[] {
  return threads.flatMap((thread) =>
    findHits(thread.messages, query).map((hit) => ({ ...hit, conversationID: thread.conversationID })),
  );
}

export function rangesOf(query: string, text: string): { start: number; length: number }[] {
  const needle = query.trim();
  if (!needle || !text) return [];
  const haystack = text.toLowerCase();
  const folded = needle.toLowerCase();
  const results: { start: number; length: number }[] = [];
  let location = 0;
  while (location < haystack.length) {
    const found = haystack.indexOf(folded, location);
    if (found < 0) break;
    results.push({ start: found, length: needle.length });
    location = found + Math.max(needle.length, 1);
  }
  return results;
}

export function bodyText(message: Message): string {
  const rawHtml = message.htmlBody?.trim() || (looksLikeHtml(message.body) ? message.body : "");
  if (rawHtml) {
    return editorPlainText(emailHtmlForBubble(rawHtml, { senderEmail: message.from }));
  }
  return peelEmail(message.body, { senderEmail: message.from }).visibleText || message.body;
}

export function quotedText(message: Message): string {
  const stored = decodeHtmlEntities((message.quotedBody ?? "").trim());
  if (stored) return stored;
  const rawHtml = message.htmlBody?.trim() || (looksLikeHtml(message.body) ? message.body : "");
  return peelEmail(rawHtml || message.body, { senderEmail: message.from }).quotedText;
}

export function highlightPlain(
  text: string,
  query: string,
  current: ThreadFindHit | null,
  field: ThreadFindField,
  messageID: string,
): { kind: "text" | "mark"; value: string; current: boolean }[] {
  const needle = query.trim();
  if (!needle) return [{ kind: "text", value: text, current: false }];
  const ranges = rangesOf(needle, text);
  if (ranges.length === 0) return [{ kind: "text", value: text, current: false }];
  const parts: { kind: "text" | "mark"; value: string; current: boolean }[] = [];
  let cursor = 0;
  let occurrence = 0;
  for (const range of ranges) {
    if (range.start > cursor) {
      parts.push({ kind: "text", value: text.slice(cursor, range.start), current: false });
    }
    const isCurrent =
      current?.messageID === messageID &&
      current.field === field &&
      current.occurrence === occurrence;
    parts.push({
      kind: "mark",
      value: text.slice(range.start, range.start + range.length),
      current: isCurrent,
    });
    occurrence += 1;
    cursor = range.start + range.length;
  }
  if (cursor < text.length) parts.push({ kind: "text", value: text.slice(cursor), current: false });
  return parts;
}

export function highlightHtmlRoot(
  root: HTMLElement,
  query: string,
  current: ThreadFindHit | null,
  field: ThreadFindField,
  messageID: string,
): void {
  unwrapMarks(root);
  const needle = query.trim();
  if (!needle) return;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);

  const folded = needle.toLowerCase();
  let occurrence = 0;
  for (const node of nodes) {
    const text = node.data;
    if (!text) continue;
    const lower = text.toLowerCase();
    const fragments: { text: string; mark: boolean; current: boolean }[] = [];
    let i = 0;
    while (i < text.length) {
      const found = lower.indexOf(folded, i);
      if (found < 0) {
        fragments.push({ text: text.slice(i), mark: false, current: false });
        break;
      }
      if (found > i) fragments.push({ text: text.slice(i, found), mark: false, current: false });
      const isCurrent =
        current?.messageID === messageID &&
        current.field === field &&
        current.occurrence === occurrence;
      fragments.push({
        text: text.slice(found, found + needle.length),
        mark: true,
        current: isCurrent,
      });
      occurrence += 1;
      i = found + needle.length;
    }
    if (fragments.length === 1 && !fragments[0]?.mark) continue;

    const parent = node.parentNode;
    if (!parent) continue;
    const doc = node.ownerDocument;
    for (const fragment of fragments) {
      if (!fragment.text) continue;
      if (!fragment.mark) {
        parent.insertBefore(doc.createTextNode(fragment.text), node);
        continue;
      }
      const mark = doc.createElement("mark");
      mark.className = fragment.current ? "thread-find is-current" : "thread-find";
      mark.textContent = fragment.text;
      parent.insertBefore(mark, node);
    }
    parent.removeChild(node);
  }
}

/** Paint every search term. Find's single-query highlighter owns the current hit. */
export function highlightHtmlTerms(root: HTMLElement, terms: readonly string[]): void {
  unwrapMarks(root);
  const needles = terms.map((term) => term.trim()).filter((term) => term.length > 0);
  if (needles.length === 0) return;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);

  for (const node of nodes) {
    const parent = node.parentElement;
    if (!parent || parent.closest("script, style, mark")) continue;
    const parts = splitHighlight(node.data, needles);
    if (parts.length === 0 || (parts.length === 1 && !parts[0]?.mark)) continue;
    const doc = node.ownerDocument;
    for (const part of parts) {
      if (!part.value) continue;
      if (!part.mark) {
        parent.insertBefore(doc.createTextNode(part.value), node);
        continue;
      }
      const mark = doc.createElement("mark");
      mark.className = "thread-find";
      mark.textContent = part.value;
      parent.insertBefore(mark, node);
    }
    parent.removeChild(node);
  }
}

function unwrapMarks(root: HTMLElement): void {
  for (const mark of [...root.querySelectorAll("mark.thread-find")]) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}
