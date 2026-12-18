/**
 * Undo/redo for the composer.
 *
 * Custom edits (lists, markdown, surround, inline code) change the DOM directly,
 * so the browser's undo stack skips them and ⌘Z jumps to an older native edit.
 * This stack records every settled HTML change. Typing bursts collapse into one
 * step; a wrap, list change, or other structured edit is always its own step.
 */

type Frame = { html: string; start: number; end: number };
type Delta = "insert" | "delete" | "other";

const COALESCE_MS = 1000;
const MAX_FRAMES = 200;

function textFromHtml(html: string): string {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  return holder.textContent ?? "";
}

function textOffset(root: HTMLElement, node: Node, offset: number): number {
  if (node !== root && !root.contains(node)) return 0;
  const pre = document.createRange();
  pre.selectNodeContents(root);
  try {
    pre.setEnd(node, offset);
  } catch {
    return 0;
  }
  return pre.toString().length;
}

function capture(root: HTMLElement): Frame {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !root.contains(selection.getRangeAt(0).commonAncestorContainer)) {
    return { html: root.innerHTML, start: 0, end: 0 };
  }
  const range = selection.getRangeAt(0);
  const start = textOffset(root, range.startContainer, range.startOffset);
  const end = range.collapsed ? start : textOffset(root, range.endContainer, range.endOffset);
  return { html: root.innerHTML, start, end: Math.max(start, end) };
}

function place(root: HTMLElement, frame: Frame) {
  const selection = window.getSelection();
  if (!selection) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let startNode: Text | null = null;
  let startOffset = 0;
  let endNode: Text | null = null;
  let endOffset = 0;
  let last: Text | null = null;
  let current: Node | null;
  while ((current = walker.nextNode())) {
    const text = current as Text;
    last = text;
    const next = seen + text.length;
    if (!startNode && frame.start <= next) {
      startNode = text;
      startOffset = frame.start - seen;
    }
    if (!endNode && frame.end <= next) {
      endNode = text;
      endOffset = frame.end - seen;
      break;
    }
    seen = next;
  }
  const range = document.createRange();
  if (startNode && endNode) {
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
  } else if (last) {
    range.setStart(last, last.length);
    range.collapse(true);
  } else {
    range.selectNodeContents(root);
    range.collapse(true);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

function classify(before: Frame, after: Frame): Delta {
  const prev = textFromHtml(before.html);
  const next = textFromHtml(after.html);
  if (next.length === prev.length + 1 && after.start === after.end && after.start === before.start + 1) {
    const at = before.start;
    if (next.slice(0, at) === prev.slice(0, at) && next.slice(at + 1) === prev.slice(at)) return "insert";
  }
  if (prev.length === next.length + 1 && after.start === after.end && before.start === after.start + 1) {
    const at = after.start;
    if (prev.slice(0, at) === next.slice(0, at) && prev.slice(at + 1) === next.slice(at)) return "delete";
  }
  return "other";
}

function insertedChar(before: Frame, after: Frame): string {
  if (classify(before, after) !== "insert") return "";
  return textFromHtml(after.html).charAt(before.start);
}

export type ComposerHistory = {
  attach(root: HTMLElement): void;
  detach(): void;
  reset(root: HTMLElement): void;
  /** The next DOM change is typing (coalesced) or a structured edit (its own step). */
  expect(mode: "type" | "edit"): void;
  /** Ignore DOM changes until release, then record them as one undo step. */
  hold(): void;
  release(): void;
  undo(root: HTMLElement): boolean;
  redo(root: HTMLElement): boolean;
  reselect(root: HTMLElement): void;
  flush(): void;
};

export function createComposerHistory(): ComposerHistory {
  let undo: Frame[] = [];
  let redo: Frame[] = [];
  let current: Frame | null = null;
  let applied: Frame | null = null;
  let root: HTMLElement | null = null;
  let observer: MutationObserver | null = null;
  let onSelect: (() => void) | null = null;
  let applying = false;
  let scheduled = false;
  let mode: "type" | "edit" = "edit";
  let modeSet = false;
  let held = 0;
  let lastDelta: Delta = "other";
  let closedWord = false;
  let lastAt = 0;

  function flush() {
    scheduled = false;
    if (!root || applying || !current) return;
    const next = capture(root);
    if (next.html === current.html) {
      current = next;
      modeSet = false;
      mode = "edit";
      return;
    }
    const now = Date.now();
    const delta = classify(current, next);
    const typed = modeSet && mode === "type";
    const burst =
      typed &&
      delta !== "other" &&
      delta === lastDelta &&
      now - lastAt < COALESCE_MS &&
      !(delta === "insert" && closedWord);
    if (!burst) {
      undo.push(current);
      if (undo.length > MAX_FRAMES) undo.shift();
    }
    redo = [];
    if (delta === "insert") closedWord = /\s/.test(insertedChar(current, next));
    else if (delta !== "delete") closedWord = false;
    lastDelta = delta;
    lastAt = now;
    current = next;
    modeSet = false;
    mode = "edit";
  }

  function schedule() {
    if (applying || scheduled) return;
    scheduled = true;
    queueMicrotask(flush);
  }

  function apply(el: HTMLElement, frame: Frame) {
    applying = true;
    el.innerHTML = frame.html;
    applied = frame;
    current = frame;
    place(el, frame);
    queueMicrotask(() => {
      applying = false;
    });
  }

  return {
    attach(el) {
      if (root === el) return;
      this.detach();
      root = el;
      current = capture(el);
      observer = new MutationObserver(() => schedule());
      observer.observe(el, { subtree: true, childList: true, characterData: true, attributes: true });
      onSelect = () => {
        if (applying || !root || !current) return;
        const live = capture(root);
        if (live.html === current.html) current = live;
      };
      document.addEventListener("selectionchange", onSelect);
    },
    detach() {
      observer?.disconnect();
      observer = null;
      if (onSelect) document.removeEventListener("selectionchange", onSelect);
      onSelect = null;
      root = null;
    },
    reset(el) {
      applying = true;
      undo = [];
      redo = [];
      current = capture(el);
      applied = null;
      lastDelta = "other";
      closedWord = false;
      modeSet = false;
      queueMicrotask(() => {
        applying = false;
      });
    },
    expect(next) {
      if (!modeSet) {
        mode = next;
        modeSet = true;
      }
    },
    hold() {
      held += 1;
      applying = true;
    },
    release() {
      if (held === 0) return;
      held -= 1;
      if (held > 0) return;
      applying = false;
      flush();
    },
    undo(el) {
      flush();
      if (!undo.length || !current) return false;
      redo.push(current);
      apply(el, undo.pop()!);
      return true;
    },
    redo(el) {
      flush();
      if (!redo.length || !current) return false;
      undo.push(current);
      apply(el, redo.pop()!);
      return true;
    },
    reselect(el) {
      if (applied && el.isConnected) place(el, applied);
    },
    flush,
  };
}
