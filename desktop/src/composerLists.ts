/** Real lists in the composer: markdown triggers, Tab, and ⌘[ / ⌘]. */

export type ListKind = "ul" | "ol";

const BULLETS = ["disc", "circle", "square"];
const NUMBERS = ["decimal", "lower-alpha", "lower-roman"];

export function listMarker(prefix: string): { kind: ListKind; start?: number } | null {
  if (prefix === "-" || prefix === "*" || prefix === "+") return { kind: "ul" };
  const match = prefix.match(/^(\d+)[.)]$/);
  if (!match) return null;
  const start = Number(match[1]);
  if (!Number.isFinite(start) || start < 1) return null;
  return { kind: "ol", start };
}

function isList(el: HTMLElement | null): el is HTMLElement {
  return !!el && (el.tagName === "UL" || el.tagName === "OL");
}

function closestLi(node: Node, root: HTMLElement): HTMLElement | null {
  let current: Node | null = node;
  while (current && current !== root) {
    if (current instanceof HTMLElement && current.tagName === "LI") return current;
    current = current.parentNode;
  }
  return null;
}

/** Text that belongs to this item, skipping text inside a nested list. */
function itemText(li: HTMLElement): Text | null {
  const stack: Node[] = [...li.childNodes];
  while (stack.length) {
    const node = stack.shift();
    if (!node) continue;
    if (node.nodeType === Node.TEXT_NODE) {
      if ((node as Text).data.length) return node as Text;
      continue;
    }
    if (node instanceof HTMLElement && (node.tagName === "UL" || node.tagName === "OL")) continue;
    stack.unshift(...node.childNodes);
  }
  return null;
}

type CaretMark = { node: Text; offset: number } | null;

function markItemCaret(li: HTMLElement): CaretMark {
  const text = itemText(li);
  if (!text) return null;
  const selection = window.getSelection();
  if (selection?.rangeCount && selection.getRangeAt(0).startContainer === text) {
    return { node: text, offset: Math.min(selection.getRangeAt(0).startOffset, text.data.length) };
  }
  return { node: text, offset: text.data.length };
}

function restoreMark(mark: CaretMark) {
  if (!mark?.node.isConnected) return;
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.setStart(mark.node, Math.min(mark.offset, mark.node.data.length));
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * The item the caret is in. A caret parked on the list element itself (common after the
 * browser normalizes a nested item) still resolves to that item, not the parent line.
 */
function listItemAtCaret(root: HTMLElement): HTMLElement | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return null;
  const node = range.startContainer;
  if (node instanceof HTMLElement && (node.tagName === "UL" || node.tagName === "OL")) {
    const index = range.startOffset > 0 ? range.startOffset - 1 : range.startOffset;
    const child = node.childNodes[index];
    const fromChild = child ? closestLi(child, root) : null;
    if (fromChild) return fromChild;
  }
  return closestLi(node, root);
}

function collapsedRange(root: HTMLElement): Range | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return null;
  return range;
}

function placeCaretIn(el: HTMLElement) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  if (meaningfulText(el)) {
    range.selectNodeContents(el);
    range.collapse(false);
  } else {
    range.setStart(el, 0);
    range.collapse(true);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

function meaningfulText(node: Node): string {
  return (node.textContent ?? "").replace(/[\u200B\uFEFF\s]/g, "");
}

function isVisuallyEmpty(li: HTMLElement): boolean {
  if (li.querySelector("ul, ol, img")) return false;
  return meaningfulText(li).length === 0;
}

function blankElement(el: HTMLElement): boolean {
  if (el.querySelector("img")) return false;
  return meaningfulText(el).length === 0;
}

function blankFragment(frag: DocumentFragment): boolean {
  const probe = document.createElement("div");
  probe.appendChild(frag.cloneNode(true));
  return blankElement(probe);
}

function ensureBreak(el: HTMLElement) {
  if (!el.firstChild) el.appendChild(document.createElement("br"));
}

/** Depth among ancestor lists of the same tag. 0 is a filled bullet or 1. 2. 3. */
function styleList(list: HTMLElement) {
  const kinds = list.tagName === "OL" ? NUMBERS : BULLETS;
  let depth = 0;
  let node = list.parentElement;
  while (node) {
    if (node.tagName === list.tagName) depth += 1;
    node = node.parentElement;
  }
  const type = kinds[depth % kinds.length] ?? kinds[0];
  list.style.margin = "0.15em 0";
  list.style.paddingLeft = "1.4em";
  // Inside the line, so a bullet and a number share one left edge. 10. grows right and stays visible.
  list.style.listStylePosition = "inside";
  list.style.listStyleType = type;
}

function createList(kind: ListKind, start?: number): HTMLElement {
  const list = document.createElement(kind);
  if (kind === "ol" && start && start > 1) list.setAttribute("start", String(start));
  styleList(list);
  return list;
}

function canJoin(prev: Element | null, kind: ListKind, start?: number): prev is HTMLElement {
  if (!(prev instanceof HTMLElement) || prev.tagName !== kind.toUpperCase()) return false;
  return !(kind === "ol" && start && start > 1);
}

function removeListIfEmpty(list: HTMLElement) {
  if (!list.querySelector("li")) list.remove();
}

function takeFollowingItems(li: HTMLElement): HTMLElement[] {
  const following: HTMLElement[] = [];
  let sibling = li.nextElementSibling;
  while (sibling) {
    const next = sibling.nextElementSibling;
    if (sibling instanceof HTMLElement && sibling.tagName === "LI") following.push(sibling);
    sibling = next;
  }
  return following;
}

function trailingSameList(li: HTMLElement, tag: string): HTMLElement | null {
  for (let i = li.childNodes.length - 1; i >= 0; i--) {
    const child = li.childNodes[i];
    if (!child) continue;
    if (child.nodeType === Node.TEXT_NODE && !(child as Text).data.trim()) continue;
    if (!(child instanceof HTMLElement)) return null;
    if (child.tagName === "BR") continue;
    if (child.tagName === tag) return child;
    return null;
  }
  return null;
}

function nestFollowing(li: HTMLElement, kind: ListKind, following: HTMLElement[]) {
  if (!following.length) return;
  let nested = trailingSameList(li, kind.toUpperCase());
  if (!nested) {
    nested = document.createElement(kind);
    li.appendChild(nested);
    styleList(nested);
  }
  for (const item of following) nested.appendChild(item);
}

export function indentListItem(li: HTMLElement): boolean {
  const parent = li.parentElement;
  if (!isList(parent)) return false;
  const prev = li.previousElementSibling;
  if (!(prev instanceof HTMLElement) || prev.tagName !== "LI") return false;
  const kind = parent.tagName.toLowerCase() as ListKind;
  let nested = trailingSameList(prev, parent.tagName);
  if (!nested) {
    nested = document.createElement(kind);
    prev.appendChild(nested);
  }
  nested.appendChild(li);
  styleList(nested);
  return true;
}

export function outdentListItem(li: HTMLElement): boolean {
  const parent = li.parentElement;
  if (!isList(parent)) return false;
  const kind = parent.tagName.toLowerCase() as ListKind;
  const container = parent.parentElement;
  const following = takeFollowingItems(li);

  if (container instanceof HTMLElement && container.tagName === "LI" && container.parentElement) {
    container.parentElement.insertBefore(li, container.nextSibling);
    nestFollowing(li, kind, following);
    removeListIfEmpty(parent);
    return true;
  }

  const host = parent.parentElement;
  if (!host) return false;
  const block = document.createElement("div");
  while (li.firstChild) block.appendChild(li.firstChild);
  ensureBreak(block);
  host.insertBefore(block, parent.nextSibling);
  if (following.length) {
    const rest = document.createElement(kind);
    for (const item of following) rest.appendChild(item);
    host.insertBefore(rest, block.nextSibling);
    styleList(rest);
  }
  li.remove();
  removeListIfEmpty(parent);
  placeCaretIn(block);
  return true;
}

function exitEmptyListItem(li: HTMLElement): boolean {
  const parent = li.parentElement;
  if (!isList(parent)) return false;
  const container = parent.parentElement;

  if (container instanceof HTMLElement && container.tagName === "LI" && container.parentElement) {
    const fresh = document.createElement("li");
    fresh.appendChild(document.createElement("br"));
    container.parentElement.insertBefore(fresh, container.nextSibling);
    li.remove();
    removeListIfEmpty(parent);
    placeCaretIn(fresh);
    return true;
  }

  const host = parent.parentElement;
  if (!host) return false;
  const following = takeFollowingItems(li);
  const block = document.createElement("div");
  block.appendChild(document.createElement("br"));
  host.insertBefore(block, parent.nextSibling);
  if (following.length) {
    const kind = parent.tagName.toLowerCase() as ListKind;
    const rest = document.createElement(kind);
    for (const item of following) rest.appendChild(item);
    host.insertBefore(rest, block.nextSibling);
    styleList(rest);
  }
  li.remove();
  removeListIfEmpty(parent);
  placeCaretIn(block);
  return true;
}

function selectedListItems(root: HTMLElement): HTMLElement[] {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return [];
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return [];
  const start = listItemAtCaret(root);
  if (!start) return [];
  if (range.collapsed) return [start];
  const end = closestLi(range.endContainer, root) ?? start;
  const all: HTMLElement[] = [...root.querySelectorAll("li")];
  const from = all.indexOf(start);
  const to = all.indexOf(end);
  if (from < 0 || to < 0) return [start];
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  return all.slice(lo, hi + 1);
}

/**
 * Indent or outdent the list item under the caret.
 * Returns a function that puts the caret back in that same item, or null when the caret is not in a list.
 * Call the function again after anything that rewrites the editor, so the caret does not hop to the line above.
 */
export function adjustComposerLists(root: HTMLElement, direction: 1 | -1): (() => void) | null {
  const items = selectedListItems(root);
  if (!items.length) return null;
  const targets = items.filter((li) => !items.some((other) => other !== li && other.contains(li)));
  const marks = targets.map(markItemCaret);
  for (const li of targets) {
    if (direction > 0) indentListItem(li);
    else outdentListItem(li);
  }
  const restore = () => {
    for (const mark of marks) restoreMark(mark);
  };
  restore();
  return restore;
}

/** Enter in a list item: another item, or leave the list when the item is empty. */
export function continueComposerList(root: HTMLElement): boolean {
  const range = collapsedRange(root);
  if (!range) return false;
  const li = closestLi(range.startContainer, root);
  if (!li) return false;
  if (isVisuallyEmpty(li)) return exitEmptyListItem(li);

  const tail = document.createRange();
  tail.setStart(range.startContainer, range.startOffset);
  tail.setEnd(li, li.childNodes.length);
  const frag = tail.extractContents();
  const next = document.createElement("li");
  if (blankFragment(frag)) next.appendChild(document.createElement("br"));
  else next.appendChild(frag);
  if (isVisuallyEmpty(li)) li.appendChild(document.createElement("br"));
  li.parentElement?.insertBefore(next, li.nextSibling);
  placeCaretIn(next);
  return true;
}

function closestBlock(node: Node, root: HTMLElement): HTMLElement {
  const blocks = new Set(["P", "DIV", "BLOCKQUOTE", "PRE", "LI", "H1", "H2", "H3", "H4", "H5", "H6"]);
  let current: Node | null = node;
  while (current && current !== root) {
    if (current instanceof HTMLElement && blocks.has(current.tagName)) return current;
    current = current.parentNode;
  }
  return root;
}

function hasLineBreak(block: HTMLElement): boolean {
  if (block.querySelector("br")) return true;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let current = walker.nextNode();
  while (current) {
    if ((current as Text).data.includes("\n")) return true;
    current = walker.nextNode();
  }
  return false;
}

function lineEnd(block: HTMLElement, startNode: Node, startOffset: number): { node: Node; offset: number } {
  if (startNode.nodeType === Node.TEXT_NODE) {
    const nl = (startNode as Text).data.indexOf("\n", startOffset);
    if (nl >= 0) return { node: startNode, offset: nl };
  }
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  walker.currentNode = startNode;
  let current: Node | null = startNode.nodeType === Node.TEXT_NODE ? walker.nextNode() : startNode;
  if (current === startNode && startNode.nodeType !== Node.TEXT_NODE) current = walker.nextNode();
  while (current) {
    if (current instanceof HTMLElement && current.tagName === "BR") {
      const parent = current.parentNode ?? block;
      return { node: parent, offset: [...parent.childNodes].indexOf(current as ChildNode) };
    }
    if (current.nodeType === Node.TEXT_NODE && current !== startNode) {
      const nl = (current as Text).data.indexOf("\n");
      if (nl >= 0) return { node: current, offset: nl };
    }
    current = walker.nextNode();
  }
  return { node: block, offset: block.childNodes.length };
}

function retagListItem(li: HTMLElement, kind: ListKind, start?: number): boolean {
  const parent = li.parentElement;
  if (!isList(parent)) return false;
  const following = takeFollowingItems(li);
  const list = createList(kind, start);
  list.appendChild(li);
  parent.after(list);
  if (following.length) {
    const rest = document.createElement(parent.tagName.toLowerCase());
    for (const item of following) rest.appendChild(item);
    list.after(rest);
    styleList(rest);
  }
  removeListIfEmpty(parent);
  placeCaretIn(li);
  return true;
}

function replaceBlockWithList(block: HTMLElement, kind: ListKind, start?: number) {
  const li = document.createElement("li");
  while (block.firstChild) li.appendChild(block.firstChild);
  if (blankElement(li)) {
    li.replaceChildren();
    li.appendChild(document.createElement("br"));
  }
  const prev = block.previousElementSibling;
  if (canJoin(prev, kind, start)) {
    prev.appendChild(li);
    block.remove();
    placeCaretIn(li);
    return;
  }
  const list = createList(kind, start);
  list.appendChild(li);
  block.replaceWith(list);
  placeCaretIn(li);
}

function insertListAtCaret(block: HTMLElement, kind: ListKind, start?: number) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const caret = selection.getRangeAt(0);
  const extract = document.createRange();
  extract.setStart(caret.startContainer, caret.startOffset);
  const boundary = lineEnd(block, caret.startContainer, caret.startOffset);
  extract.setEnd(boundary.node, boundary.offset);
  const li = document.createElement("li");
  li.appendChild(extract.extractContents());
  if (blankElement(li)) {
    li.replaceChildren();
    li.appendChild(document.createElement("br"));
  }
  const list = createList(kind, start);
  list.appendChild(li);
  const point = selection.getRangeAt(0);
  point.collapse(true);
  point.insertNode(list);
  const next = list.nextSibling;
  if (next instanceof HTMLElement && next.tagName === "BR") next.remove();
  placeCaretIn(li);
}

/** Turn the block at the caret into a real list item. The marker text is already gone. */
export function promoteCaretToList(root: HTMLElement, kind: ListKind, start?: number): boolean {
  const range = collapsedRange(root);
  if (!range) return false;
  const li = closestLi(range.startContainer, root);
  if (li) {
    const parent = li.parentElement;
    if (parent && parent.tagName === kind.toUpperCase()) {
      if (kind === "ol" && start && start > 1 && parent.childElementCount === 1) {
        parent.setAttribute("start", String(start));
      }
      placeCaretIn(li);
      return true;
    }
    return retagListItem(li, kind, start);
  }
  const block = closestBlock(range.startContainer, root);
  if (block !== root && !hasLineBreak(block)) {
    replaceBlockWithList(block, kind, start);
    return true;
  }
  insertListAtCaret(block, kind, start);
  return true;
}
