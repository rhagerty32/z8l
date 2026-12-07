/** Wrap a highlight when an opening bracket, quote, or backtick is typed. */

import { applyInlineCode } from "./composerInlineFormat.ts";

export type SurroundPair = { open: string; close: string };
export type SelectionWrap = { kind: "pair"; open: string; close: string } | { kind: "code" };

const PAIRS: Record<string, string> = {
  "(": ")",
  "{": "}",
  "[": "]",
  '"': '"',
};

function wrapFor(char: string): SelectionWrap | null {
  if (char === "`") return { kind: "code" };
  const close = PAIRS[char];
  if (!close) return null;
  return { kind: "pair", open: char, close };
}

export function selectionWrapFromKey(
  key: string,
  modifiers: { meta?: boolean; ctrl?: boolean; alt?: boolean },
): SelectionWrap | null {
  if (modifiers.meta || modifiers.ctrl || modifiers.alt) return null;
  return wrapFor(key);
}

export function selectionWrapFromBeforeInput(event: InputEvent): SelectionWrap | null {
  if (event.inputType !== "insertText" || event.data == null) return null;
  return wrapFor(event.data);
}

function insideCode(node: Node, root: HTMLElement): boolean {
  let el: HTMLElement | null = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  while (el && el !== root) {
    if (el.tagName === "CODE" && !el.closest("pre")) return true;
    el = el.parentElement;
  }
  return false;
}

function selectionIn(root: HTMLElement): Range | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  return range;
}

/** Wrap the highlight. A backtick becomes inline code; the others insert their pair. */
export function applySelectionWrap(root: HTMLElement, wrap: SelectionWrap): boolean {
  const range = selectionIn(root);
  if (!range) return false;
  if (wrap.kind === "code") {
    if (insideCode(range.startContainer, root) && insideCode(range.endContainer, root)) return true;
    applyInlineCode(root, true);
    return true;
  }
  return surroundSelection(root, wrap);
}

/** Insert the pair around the highlight and leave that same text selected. */
export function surroundSelection(root: HTMLElement, pair: SurroundPair): boolean {
  const range = selectionIn(root);
  const selection = window.getSelection();
  if (!range || !selection) return false;

  const contents = range.extractContents();
  const open = document.createTextNode(pair.open);
  const close = document.createTextNode(pair.close);
  const fragment = document.createDocumentFragment();
  fragment.append(open, contents, close);
  range.insertNode(fragment);

  const inner = document.createRange();
  inner.setStartAfter(open);
  inner.setEndBefore(close);
  selection.removeAllRanges();
  selection.addRange(inner);
  return true;
}
