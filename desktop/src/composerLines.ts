/** Move whole draft lines with ⌥↑ / ⌥↓, the way an editor moves the lines a selection touches. */

type Mark = { node: Node; offset: number; endNode: Node; endOffset: number; collapsed: boolean };

function isList(node: Element | null): node is HTMLElement {
  return node instanceof HTMLElement && (node.tagName === "UL" || node.tagName === "OL");
}

function isLi(node: Element | null): node is HTMLElement {
  return node instanceof HTMLElement && node.tagName === "LI";
}

function isPlainBlock(node: Node): node is HTMLElement {
  if (!(node instanceof HTMLElement)) return false;
  const tag = node.tagName;
  return tag === "P" || tag === "DIV" || tag === "BLOCKQUOTE" || tag === "PRE" || /^H[1-6]$/.test(tag);
}

function isSpacer(node: Node): boolean {
  return node.nodeType === Node.TEXT_NODE && !(node.textContent ?? "").replace(/[\u200B\uFEFF]/g, "").trim();
}

function nextElement(node: Node): Element | null {
  let cursor = node.nextSibling;
  while (cursor && isSpacer(cursor)) cursor = cursor.nextSibling;
  return cursor instanceof Element ? cursor : null;
}

function prevElement(node: Node): Element | null {
  let cursor = node.previousSibling;
  while (cursor && isSpacer(cursor)) cursor = cursor.previousSibling;
  return cursor instanceof Element ? cursor : null;
}

/** Bare text and <br> lines become divs so a caret inside them survives the move. */
function wrapLooseLines(container: HTMLElement) {
  const kids = [...container.childNodes];
  let buf: Node[] = [];
  const flush = () => {
    const nodes = buf;
    buf = [];
    if (!nodes.some((node) => !isSpacer(node))) return;
    const div = document.createElement("div");
    container.insertBefore(div, nodes[0]);
    for (const node of nodes) div.appendChild(node);
    if (!div.firstChild) div.appendChild(document.createElement("br"));
  };
  for (const node of kids) {
    if (node instanceof HTMLElement && (isPlainBlock(node) || isList(node))) {
      flush();
      continue;
    }
    if (node instanceof HTMLBRElement) {
      buf.push(node);
      flush();
      continue;
    }
    buf.push(node);
  }
  flush();
}

function hasLooseLines(container: HTMLElement): boolean {
  let loose = false;
  let other = false;
  for (const node of container.childNodes) {
    if (isSpacer(node)) continue;
    if (node instanceof HTMLElement && (isPlainBlock(node) || isList(node))) other = true;
    else loose = true;
  }
  return loose && (other || [...container.childNodes].some((node) => node instanceof HTMLBRElement));
}

function lineElement(node: Node, root: HTMLElement): HTMLElement | null {
  let block: HTMLElement | null = null;
  let current: Node | null = node;
  while (current && current !== root) {
    if (current instanceof HTMLElement) {
      if (current.tagName === "LI") return current;
      if (!block && isPlainBlock(current)) block = current;
    }
    current = current.parentNode;
  }
  return block;
}

function childLine(root: HTMLElement, index: number): HTMLElement | null {
  const child = root.childNodes[index];
  if (!child || isSpacer(child)) return null;
  if (child instanceof HTMLElement && isList(child)) {
    const item = child.querySelector("li");
    return item instanceof HTMLElement ? item : null;
  }
  return lineElement(child, root);
}

function lineFromPoint(root: HTMLElement, node: Node, offset: number, edge: "start" | "end"): HTMLElement | null {
  if (node === root) {
    if (!root.childNodes.length) return null;
    const index = edge === "end" ? Math.max(0, offset - 1) : Math.min(offset, root.childNodes.length - 1);
    return childLine(root, index);
  }
  return lineElement(node, root);
}

function endsAtLineStart(range: Range, line: HTMLElement): boolean {
  if (range.collapsed) return false;
  if (range.endOffset !== 0) return false;
  return range.endContainer === line || range.endContainer === line.firstChild;
}

function siblingSpan(start: HTMLElement, end: HTMLElement): HTMLElement[] | null {
  if (start === end) return [start];
  const parent = start.parentElement;
  if (!parent || end.parentElement !== parent) return null;
  const kids = [...parent.children];
  const from = kids.indexOf(start);
  const to = kids.indexOf(end);
  if (from < 0 || to < 0) return null;
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  return kids.slice(lo, hi + 1) as HTMLElement[];
}

function insertBefore(ref: Node, nodes: Node[]) {
  const parent = ref.parentNode;
  if (!parent) return;
  for (const node of nodes) parent.insertBefore(node, ref);
}

function insertAfter(ref: Node, nodes: Node[]) {
  const parent = ref.parentNode;
  if (!parent) return;
  const anchor = ref.nextSibling;
  for (const node of nodes) parent.insertBefore(node, anchor);
}

function toDiv(li: HTMLElement): HTMLElement {
  const div = document.createElement("div");
  while (li.firstChild) div.appendChild(li.firstChild);
  if (!div.firstChild) div.appendChild(document.createElement("br"));
  li.remove();
  return div;
}

function toLi(block: HTMLElement): HTMLElement {
  const li = document.createElement("li");
  const parent = block.parentNode;
  if (parent) parent.insertBefore(li, block);
  while (block.firstChild) li.appendChild(block.firstChild);
  if (!li.firstChild) li.appendChild(document.createElement("br"));
  block.remove();
  return li;
}

function firstText(el: Node): Text | null {
  if (el.nodeType === Node.TEXT_NODE) return el as Text;
  for (const child of el.childNodes) {
    const found = firstText(child);
    if (found) return found;
  }
  return null;
}

/** A caret stored as a child index on the editor stays behind when the line moves. Anchor it to the text. */
function deepen(node: Node, offset: number, line: HTMLElement): { node: Node; offset: number } {
  if (node.nodeType === Node.TEXT_NODE && line.contains(node)) return { node, offset };
  if ((node === line || line.contains(node)) && node instanceof HTMLElement) {
    const child = node.childNodes[Math.min(offset, Math.max(0, node.childNodes.length - 1))];
    if (child?.nodeType === Node.TEXT_NODE) {
      const atEnd = offset >= node.childNodes.length;
      return { node: child, offset: atEnd ? (child as Text).data.length : Math.min(offset, (child as Text).data.length) };
    }
  }
  const text = firstText(line);
  if (text) return { node: text, offset: Math.min(offset, text.data.length) };
  return { node: line, offset: 0 };
}

function dropPinnedNumbers(nodes: HTMLElement[]) {
  for (const node of nodes) {
    if (node.tagName === "LI") node.removeAttribute("value");
  }
}

function removeListIfEmpty(list: HTMLElement) {
  if (!list.querySelector("li")) list.remove();
}

/** Step out of a list: a top-level item becomes a normal line, a nested item joins the list outside it. */
function leaveList(items: HTMLElement[], offset: -1 | 1): boolean {
  const list = items[0]?.parentElement;
  if (!list || !isList(list)) return false;
  const parentLi = list.parentElement;
  if (parentLi && isLi(parentLi) && parentLi.parentElement && isList(parentLi.parentElement)) {
    if (offset < 0) insertBefore(parentLi, items);
    else insertAfter(parentLi, items);
    dropPinnedNumbers(items);
    removeListIfEmpty(list);
    return true;
  }
  const host = list.parentElement;
  if (!host) return false;
  const blocks = items.map(toDiv);
  if (offset < 0) insertBefore(list, blocks);
  else insertAfter(list, blocks);
  removeListIfEmpty(list);
  return true;
}

function enterList(blocks: HTMLElement[], list: HTMLElement, where: "start" | "end"): boolean {
  const items = blocks.map(toLi);
  if (where === "start") {
    const first = [...list.children].find((el) => el.tagName === "LI") ?? null;
    if (first) insertBefore(first, items);
    else for (const item of items) list.appendChild(item);
  } else {
    for (const item of items) list.appendChild(item);
  }
  dropPinnedNumbers(items);
  return true;
}

function moveGroup(group: HTMLElement[], offset: -1 | 1): boolean {
  const parent = group[0]?.parentElement;
  if (!parent || group.some((node) => node.parentElement !== parent)) return false;
  const first = group[0];
  const last = group[group.length - 1];
  dropPinnedNumbers(group);

  if (isLi(first)) {
    if (offset > 0) {
      const next = last.nextElementSibling;
      if (isLi(next)) {
        insertAfter(next, group);
        return true;
      }
      return leaveList(group, 1);
    }
    const prev = first.previousElementSibling;
    if (isLi(prev)) {
      insertBefore(prev, group);
      return true;
    }
    return leaveList(group, -1);
  }

  if (offset > 0) {
    const next = nextElement(last);
    if (!next) return false;
    if (isList(next)) return enterList(group, next, "start");
    insertAfter(next, group);
    return true;
  }
  const prev = prevElement(first);
  if (!prev) return false;
  if (isList(prev)) return enterList(group, prev, "end");
  insertBefore(prev, group);
  return true;
}

function clamp(node: Node, offset: number): number {
  if (node.nodeType === Node.TEXT_NODE) return Math.max(0, Math.min(offset, (node as Text).data.length));
  return Math.max(0, Math.min(offset, node.childNodes.length));
}

function restore(mark: Mark) {
  if (!mark.node.isConnected) return;
  const selection = window.getSelection();
  if (!selection) return;
  const start = clamp(mark.node, mark.offset);
  const endNode = mark.collapsed || !mark.endNode.isConnected ? mark.node : mark.endNode;
  const end = mark.collapsed || !mark.endNode.isConnected ? start : clamp(mark.endNode, mark.endOffset);
  try {
    if (typeof selection.setBaseAndExtent === "function") {
      selection.setBaseAndExtent(mark.node, start, endNode, end);
      return;
    }
    const range = document.createRange();
    range.setStart(mark.node, start);
    range.setEnd(endNode, end);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    return;
  }
}

function selectedLines(root: HTMLElement, range: Range): HTMLElement[] | null {
  const start = lineFromPoint(root, range.startContainer, range.startOffset, "start");
  if (!start) return null;
  if (range.collapsed) return [start];
  let end = lineFromPoint(root, range.endContainer, range.endOffset, "end");
  if (!end) return [start];
  if (end !== start && endsAtLineStart(range, end)) {
    const span = siblingSpan(start, end);
    if (span && span.length > 1) return span.slice(0, -1);
    return [start];
  }
  return siblingSpan(start, end) ?? [start];
}

/** Direct `<br>` breaks inside one block. A trailing break is the caret marker, not an extra line. */
function contentPieces(block: HTMLElement): Node[][] | null {
  const nodes = [...block.childNodes];
  if (!nodes.some((node) => node instanceof HTMLBRElement)) return null;
  const pieces: Node[][] = [[]];
  for (const node of nodes) {
    if (node instanceof HTMLBRElement) pieces.push([]);
    else pieces[pieces.length - 1].push(node);
  }
  while (pieces.length > 0 && pieces[pieces.length - 1].length === 0) pieces.pop();
  if (pieces.length < 2) return null;
  return pieces;
}

/** Enter in the draft inserts `<br>`, often inside one div. Split those into real lines before a move. */
function splitBreakBlocks(root: HTMLElement) {
  const blocks = [...root.querySelectorAll("div, p")].filter((el): el is HTMLElement => el instanceof HTMLElement);
  for (const block of blocks) {
    if (!block.isConnected || !root.contains(block)) continue;
    const pieces = contentPieces(block);
    const parent = block.parentNode;
    if (!pieces || !parent) continue;
    const tag = block.tagName === "P" ? "p" : "div";
    for (const piece of pieces) {
      const line = document.createElement(tag);
      parent.insertBefore(line, block);
      for (const node of piece) line.appendChild(node);
      if (!line.firstChild) line.appendChild(document.createElement("br"));
    }
    block.remove();
  }
}

function insidePre(node: Node): boolean {
  let current: Node | null = node.parentNode;
  while (current) {
    if (current instanceof HTMLElement && current.tagName === "PRE") return true;
    current = current.parentNode;
  }
  return false;
}

/** A draft line can be a newline inside a text node. Turn those into `<br>` lines before the move. */
function splitNewlineText(root: HTMLElement) {
  const selection = document.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  const texts: Text[] = [];
  const walk = (node: Node) => {
    for (const child of [...node.childNodes]) {
      if (child instanceof Text) {
        if (child.data.includes("\n") && !insidePre(child)) texts.push(child);
      } else walk(child);
    }
  };
  walk(root);
  for (const text of texts) splitTextOnNewlines(text, range);
}

function splitTextOnNewlines(text: Text, range: Range | null) {
  const parent = text.parentNode;
  if (!parent) return;
  const parts = text.data.split("\n");
  const startOff = range && range.startContainer === text ? range.startOffset : null;
  const endOff = range && range.endContainer === text ? range.endOffset : null;
  const pieces: { node: Node; from: number; to: number }[] = [];
  let seen = 0;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].length > 0) {
      const node = document.createTextNode(parts[i]);
      parent.insertBefore(node, text);
      pieces.push({ node, from: seen, to: seen + parts[i].length });
      seen += parts[i].length;
    }
    if (i < parts.length - 1) {
      const br = document.createElement("br");
      parent.insertBefore(br, text);
      pieces.push({ node: br, from: seen, to: seen + 1 });
      seen += 1;
    }
  }
  const locate = (offset: number) => {
    const piece = pieces.find((item, index) => offset < item.to || index === pieces.length - 1);
    if (!piece) return null;
    if (piece.node instanceof Text) return { node: piece.node, offset: Math.max(0, offset - piece.from) };
    return { node: piece.node, offset: 0 };
  };
  if (range && startOff != null) {
    const at = locate(startOff);
    if (at) range.setStart(at.node, at.offset);
  }
  if (range && endOff != null) {
    const at = locate(endOff);
    if (at) range.setEnd(at.node, at.offset);
  }
  text.remove();
}

/** Moves the lines and returns a function that puts the caret back on them. Null when nothing moved. */
export function moveComposerLines(root: HTMLElement, offset: -1 | 1): (() => void) | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer) && range.commonAncestorContainer !== root) return null;
  splitNewlineText(root);
  if (hasLooseLines(root)) wrapLooseLines(root);
  splitBreakBlocks(root);
  const group = selectedLines(root, range);
  if (!group?.length) return null;

  const start = deepen(range.startContainer, range.startOffset, group[0]);
  const end = range.collapsed ? start : deepen(range.endContainer, range.endOffset, group[group.length - 1]);
  const mark: Mark = {
    node: start.node,
    offset: start.offset,
    endNode: end.node,
    endOffset: end.offset,
    collapsed: range.collapsed,
  };
  if (!moveGroup(group, offset)) return null;

  const putBack = () => restore(mark);
  putBack();
  queueMicrotask(putBack);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(putBack);
  return putBack;
}
