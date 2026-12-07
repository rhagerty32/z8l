import { listMarker, promoteCaretToList } from "./composerLists.ts";

type LinePoint = { node: Node; offset: number };

const BLOCK_TAGS = new Set(["P", "DIV", "BLOCKQUOTE", "PRE", "LI", "H1", "H2", "H3", "H4", "H5", "H6"]);

type WrapStyle = "bold" | "italic" | "code" | "strike";

function isBlockElement(node: Node): node is HTMLElement {
  return node instanceof HTMLElement && BLOCK_TAGS.has(node.tagName);
}

function closestBlock(node: Node, root: HTMLElement): HTMLElement {
  let current: Node | null = node;
  while (current && current !== root) {
    if (isBlockElement(current) && current !== root) return current;
    current = current.parentNode;
  }
  return root;
}

function inPreOrCode(node: Node, root: HTMLElement): boolean {
  let el: HTMLElement | null = node instanceof HTMLElement ? node : node.parentElement;
  while (el && el !== root) {
    if (el.tagName === "PRE" || el.tagName === "CODE") return true;
    el = el.parentElement;
  }
  return false;
}

function collapsedCaret(root: HTMLElement): Range | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return null;
  return range;
}

function lastNewlineInText(node: Text, before: number): number {
  return node.data.lastIndexOf("\n", Math.max(0, before - 1));
}

function nodeAfter(node: Node): LinePoint {
  const parent = node.parentNode;
  if (!parent) return { node, offset: 0 };
  return { node: parent, offset: [...parent.childNodes].indexOf(node as ChildNode) + 1 };
}

function startOfLine(root: HTMLElement, caret: Range): LinePoint {
  const block = closestBlock(caret.startContainer, root);
  let node: Node | null = caret.startContainer;

  if (node.nodeType === Node.TEXT_NODE) {
    const nl = lastNewlineInText(node as Text, caret.startOffset);
    if (nl >= 0) return { node, offset: nl + 1 };
  }

  const visitPrevious = (current: Node): LinePoint | null => {
    let sibling = current.previousSibling;
    while (sibling) {
      const found = lastBoundaryIn(sibling);
      if (found) return found;
      sibling = sibling.previousSibling;
    }
    return null;
  };

  const lastBoundaryIn = (current: Node): LinePoint | null => {
    if (current instanceof HTMLBRElement) return nodeAfter(current);
    if (isBlockElement(current) && current !== block) return nodeAfter(current);
    if (current.nodeType === Node.TEXT_NODE) {
      const text = current as Text;
      const nl = text.data.lastIndexOf("\n");
      if (nl >= 0) return { node: current, offset: nl + 1 };
      return null;
    }
    for (let i = current.childNodes.length - 1; i >= 0; i--) {
      const child = current.childNodes[i];
      if (!child) continue;
      const found = lastBoundaryIn(child);
      if (found) return found;
    }
    return null;
  };

  while (node && node !== block) {
    const found = visitPrevious(node);
    if (found) return found;
    node = node.parentNode;
  }

  const foundInBlock = node ? visitPrevious(node) : null;
  if (foundInBlock) return foundInBlock;
  return { node: block, offset: 0 };
}

function lineRangeToCaret(root: HTMLElement): Range | null {
  const caret = collapsedCaret(root);
  if (!caret) return null;
  const start = startOfLine(root, caret);
  const range = document.createRange();
  try {
    range.setStart(start.node, start.offset);
    range.setEnd(caret.startContainer, caret.startOffset);
  } catch {
    return null;
  }
  return range;
}

type TextSlice = { node: Text; start: number; end: number };

function textSlicesInRange(range: Range): TextSlice[] {
  if (
    range.startContainer === range.endContainer &&
    range.startContainer.nodeType === Node.TEXT_NODE
  ) {
    const node = range.startContainer as Text;
    const start = Math.min(range.startOffset, range.endOffset);
    const end = Math.max(range.startOffset, range.endOffset);
    return end > start ? [{ node, start, end }] : [];
  }

  const ancestor =
    range.commonAncestorContainer.nodeType === Node.TEXT_NODE
      ? range.commonAncestorContainer.parentNode
      : range.commonAncestorContainer;
  if (!ancestor) return [];

  const slices: TextSlice[] = [];
  const walker = document.createTreeWalker(ancestor, NodeFilter.SHOW_TEXT);
  let current = walker.nextNode();
  while (current) {
    const node = current as Text;
    if (range.intersectsNode(node)) {
      let start = 0;
      let end = node.data.length;
      if (node === range.startContainer) start = range.startOffset;
      if (node === range.endContainer) end = range.endOffset;
      if (end > start) slices.push({ node, start, end });
    }
    current = walker.nextNode();
  }
  return slices;
}

function rangeFromOffsets(lineRange: Range, from: number, to: number): Range | null {
  const slices = textSlicesInRange(lineRange);
  let seen = 0;
  const result = document.createRange();
  let started = false;
  for (const slice of slices) {
    const len = slice.end - slice.start;
    if (!started && seen + len > from) {
      result.setStart(slice.node, slice.start + (from - seen));
      started = true;
    }
    if (started && seen + len >= to) {
      result.setEnd(slice.node, slice.start + (to - seen));
      return result;
    }
    seen += len;
  }
  if (started) {
    const last = slices[slices.length - 1];
    if (last) result.setEnd(last.node, last.end);
    return result;
  }
  return null;
}

function placeCaretAfter(node: Node) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function placeCaretInside(el: HTMLElement) {
  const selection = window.getSelection();
  if (!selection) return;
  if (!el.firstChild) el.appendChild(document.createElement("br"));
  const range = document.createRange();
  range.setStart(el, 0);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function applyWrap(style: WrapStyle, text: string): HTMLElement {
  if (style === "code") {
    const el = document.createElement("code");
    el.style.fontFamily = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    el.style.fontSize = "0.9em";
    el.textContent = text;
    return el;
  }
  const tag = style === "bold" ? "b" : style === "italic" ? "i" : "s";
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function closeMarker(
  lineRange: Range,
  prefix: string,
  marker: string,
  style: WrapStyle,
  extra = 0,
): boolean {
  const searchEnd = prefix.length;
  const search = prefix;
  const open = lastIndexOf(search, marker);
  if (open < 0) return false;
  if ((style === "italic" || style === "bold") && (marker === "*" || marker === "_")) {
    if (open > 0 && search[open - 1] === marker) return false;
  }
  if (marker === "_") {
    const previous = open > 0 ? search[open - 1] ?? "" : "";
    if (previous && /[\p{L}\p{N}]/u.test(previous)) return false;
  }
  const innerStart = open + marker.length;
  const inner = search.slice(innerStart, searchEnd);
  if (!inner) return false;
  const deleteTo = searchEnd + extra;
  const replace = rangeFromOffsets(lineRange, open, deleteTo);
  if (!replace) return false;
  replace.deleteContents();
  const wrapped = applyWrap(style, inner);
  replace.insertNode(wrapped);
  placeCaretAfter(wrapped);
  return true;
}

function lastIndexOf(haystack: string, needle: string): number {
  let found = -1;
  let probe = 0;
  while (probe + needle.length <= haystack.length) {
    const hit = haystack.indexOf(needle, probe);
    if (hit < 0) break;
    found = hit;
    probe = hit + needle.length;
  }
  return found;
}

function renameOrWrapBlock(root: HTMLElement, tag: string) {
  const caret = collapsedCaret(root);
  if (!caret) {
    const el = document.createElement(tag);
    el.appendChild(document.createElement("br"));
    root.appendChild(el);
    placeCaretInside(el);
    return;
  }
  const block = closestBlock(caret.startContainer, root);

  if (block !== root) {
    if (block.tagName.toLowerCase() === tag) {
      placeCaretInside(block);
      return;
    }
    const next = document.createElement(tag);
    while (block.firstChild) next.appendChild(block.firstChild);
    if (!next.firstChild) next.appendChild(document.createElement("br"));
    block.replaceWith(next);
    placeCaretInside(next);
    return;
  }

  const el = document.createElement(tag);
  el.appendChild(document.createElement("br"));
  caret.insertNode(el);
  placeCaretInside(el);
}

function visiblePrefix(raw: string): string {
  return raw.replace(/[\u200B\uFEFF]/g, "");
}

function convertLinePrefix(root: HTMLElement, inserting: " " | "\n"): boolean {
  const caret = collapsedCaret(root);
  if (!caret || inPreOrCode(caret.startContainer, root)) return false;
  const lineRange = lineRangeToCaret(root);
  if (!lineRange) return false;
  // A list before this line is not part of the line. Clamping keeps the marker delete inside the block.
  const block = closestBlock(caret.startContainer, root);
  const startsHere = lineRange.startContainer === block || block.contains(lineRange.startContainer);
  if (!startsHere) lineRange.setStart(block, 0);
  const prefix = visiblePrefix(lineRange.toString());

  if (inserting === " ") {
    const list = listMarker(prefix);
    if (list) {
      lineRange.deleteContents();
      try {
        lineRange.collapse(true);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(lineRange);
      } catch {
        /* deleted node may invalidate the range; promote uses the current caret */
      }
      return promoteCaretToList(root, list.kind, list.start);
    }
  }

  let tag: string | null = null;
  if (inserting === " ") {
    if (prefix === "#") tag = "h1";
    else if (prefix === "##") tag = "h2";
    else if (prefix === "###") tag = "h3";
    else if (prefix === ">") tag = "blockquote";
  } else if (prefix === "```" || prefix.startsWith("```")) {
    tag = "pre";
  }
  if (!tag) return false;
  lineRange.deleteContents();
  try {
    lineRange.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(lineRange);
  } catch {
    /* deleted node may invalidate the range; wrap uses current caret */
  }
  renameOrWrapBlock(root, tag);
  if (inserting === "\n") document.execCommand("insertLineBreak");
  return true;
}

function closeEmphasis(lineRange: Range, prefix: string, marker: "*" | "_"): boolean {
  const pair = marker + marker;
  const style: WrapStyle = "bold";
  if (prefix.endsWith(marker)) {
    if (closeMarker(lineRange, prefix.slice(0, -1), pair, style, 1)) return true;
  }
  return closeMarker(lineRange, prefix, marker, "italic");
}

function closeStrike(lineRange: Range, prefix: string): boolean {
  if (prefix.endsWith("~")) {
    return closeMarker(lineRange, prefix.slice(0, -1), "~~", "strike", 1);
  }
  return false;
}

/** Character about to be inserted that can close or convert markdown. */
export function markdownCharFromBeforeInput(event: InputEvent): string | null {
  const { inputType, data } = event;
  if (inputType === "insertParagraph" || inputType === "insertLineBreak") return "\n";
  if (inputType !== "insertText" || data == null) return null;
  if (data === " " || data === "\n" || data === "*" || data === "`" || data === "_" || data === "~") {
    return data;
  }
  return null;
}

export function markdownCharFromKey(key: string, modifiers: { meta?: boolean; ctrl?: boolean; alt?: boolean }): string | null {
  if (modifiers.meta || modifiers.ctrl || modifiers.alt) return null;
  if (key === " ") return " ";
  if (key === "Enter") return "\n";
  if (key === "*" || key === "`" || key === "_" || key === "~") return key;
  return null;
}

/**
 * Convert Swift-style markdown triggers as the closing character is typed.
 * `replacement` is the character about to be inserted (` `, `\n`, `*`, `_`, `~`, or `` ` ``).
 */
export function tryMarkdownTyping(root: HTMLElement, replacement: string): boolean {
  if (replacement === " " || replacement === "\n") {
    return convertLinePrefix(root, replacement);
  }
  const caret = collapsedCaret(root);
  if (!caret || inPreOrCode(caret.startContainer, root)) return false;
  const lineRange = lineRangeToCaret(root);
  if (!lineRange) return false;
  const prefix = lineRange.toString();
  if (replacement === "`") {
    return closeMarker(lineRange, prefix, "`", "code");
  }
  if (replacement === "*") {
    return closeEmphasis(lineRange, prefix, "*");
  }
  if (replacement === "_") {
    return closeEmphasis(lineRange, prefix, "_");
  }
  if (replacement === "~") {
    return closeStrike(lineRange, prefix);
  }
  return false;
}

export function clipboardHasRichText(data: DataTransfer | null): boolean {
  if (!data) return false;
  const types = [...data.types];
  return types.includes("text/html") || types.includes("text/rtf");
}
