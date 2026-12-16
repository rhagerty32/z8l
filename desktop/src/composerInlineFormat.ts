import { cssColorToHex } from "./composeColors.ts";

export type InlineFormatId = "bold" | "italic" | "underline" | "strikethrough";

export type InlineFlags = Record<InlineFormatId, boolean>;

export type TypingPaint = {
  color: string | null;
  background: string | null;
  code: boolean;
  plain: boolean;
};

export const emptyTypingPaint: TypingPaint = {
  color: null,
  background: null,
  code: false,
  plain: false,
};

export const emptyInlineFlags: InlineFlags = {
  bold: false,
  italic: false,
  underline: false,
  strikethrough: false,
};

const FORMAT_TAG: Record<InlineFormatId, string> = {
  bold: "b",
  italic: "i",
  underline: "u",
  strikethrough: "s",
};

const ALL_KINDS: InlineFormatId[] = ["bold", "italic", "underline", "strikethrough"];

export function flagsEqual(a: InlineFlags, b: InlineFlags): boolean {
  return ALL_KINDS.every((kind) => a[kind] === b[kind]);
}

function isFormatTag(el: HTMLElement, kind: InlineFormatId): boolean {
  const tag = el.tagName.toLowerCase();
  if (kind === "bold") return tag === "b" || tag === "strong";
  if (kind === "italic") return tag === "i" || tag === "em";
  if (kind === "underline") return tag === "u";
  return tag === "s" || tag === "strike" || tag === "del";
}

function styleText(el: HTMLElement, prop: "fontWeight" | "fontStyle" | "textDecoration" | "textDecorationLine"): string {
  const inline = el.style[prop];
  if (inline) return inline.toLowerCase();
  const raw = el.getAttribute("style")?.toLowerCase() ?? "";
  const name = prop.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  const match = raw.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`));
  return match?.[1]?.trim() ?? "";
}

function hasFormatStyle(el: HTMLElement, kind: InlineFormatId): boolean {
  if (kind === "bold") {
    const weight = styleText(el, "fontWeight");
    const numeric = Number.parseInt(weight, 10);
    return weight === "bold" || weight === "bolder" || (Number.isFinite(numeric) && numeric >= 600);
  }
  if (kind === "italic") {
    const style = styleText(el, "fontStyle");
    return style === "italic" || style === "oblique";
  }
  const deco = `${styleText(el, "textDecoration")} ${styleText(el, "textDecorationLine")}`;
  return kind === "underline" ? deco.includes("underline") : deco.includes("line-through");
}

/** Inline hosts that can carry a format as a style. Blocks stay intact. */
const STYLE_HOST = new Set(["SPAN", "FONT", "A", "B", "STRONG", "I", "EM", "U", "S", "STRIKE", "DEL", "MARK"]);

function isFormatElement(el: HTMLElement, kind: InlineFormatId): boolean {
  if (isFormatTag(el, kind)) return true;
  if (!STYLE_HOST.has(el.tagName)) return false;
  return hasFormatStyle(el, kind);
}

function scrubStyleProps(el: HTMLElement, props: string[]) {
  const names = new Set(props.map((prop) => prop.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)));
  for (const name of names) el.style.removeProperty(name);
  const raw = el.getAttribute("style");
  if (!raw) return;
  const next = raw
    .split(";")
    .map((part) => part.trim())
    .filter((part) => {
      const name = part.split(":")[0]?.trim().toLowerCase();
      return Boolean(name) && !names.has(name);
    })
    .join("; ");
  if (next) el.setAttribute("style", next);
  else el.removeAttribute("style");
}

function clearFormatStyle(el: HTMLElement, kind: InlineFormatId) {
  if (!hasFormatStyle(el, kind)) return;
  if (kind === "bold") scrubStyleProps(el, ["fontWeight"]);
  else if (kind === "italic") scrubStyleProps(el, ["fontStyle"]);
  else {
    const deco = `${styleText(el, "textDecoration")} ${styleText(el, "textDecorationLine")}`;
    const drop = kind === "underline" ? "underline" : "line-through";
    const kept = deco
      .split(/\s+/)
      .filter((part) => part && part !== drop && part !== "none")
      .filter((part, index, all) => all.indexOf(part) === index)
      .join(" ");
    scrubStyleProps(el, ["textDecoration", "textDecorationLine"]);
    if (kept) el.style.textDecoration = kept;
  }
}

export function flagsAtNode(node: Node, root: HTMLElement): InlineFlags {
  const flags = { ...emptyInlineFlags };
  let el: HTMLElement | null =
    node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);

  while (el && el !== root) {
    for (const kind of ALL_KINDS) {
      if (isFormatElement(el, kind)) flags[kind] = true;
    }
    el = el.parentElement;
  }

  return flags;
}

function findFormatAncestor(node: Node, root: HTMLElement, kind: InlineFormatId): HTMLElement | null {
  let el: HTMLElement | null =
    node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);

  while (el && el !== root) {
    if (isFormatElement(el, kind)) return el;
    el = el.parentElement;
  }

  return null;
}

function unwrapElement(el: HTMLElement) {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  parent.removeChild(el);
}

function stripFormatFromTree(node: Node, kind: InlineFormatId) {
  for (const child of Array.from(node.childNodes)) stripFormatFromTree(child, kind);
  if (!(node instanceof HTMLElement)) return;
  clearFormatStyle(node, kind);
  if (isFormatTag(node, kind)) {
    unwrapElement(node);
    return;
  }
  if (node.tagName === "SPAN" && !node.getAttribute("style") && !node.className && !node.id) unwrapElement(node);
}

function getTextNodesInRange(range: Range): Text[] {
  if (
    range.startContainer === range.endContainer &&
    range.startContainer.nodeType === Node.TEXT_NODE
  ) {
    const text = range.startContainer as Text;
    return text.data.length > 0 ? [text] : [];
  }

  const ancestor = range.commonAncestorContainer;
  const walkerRoot =
    ancestor.nodeType === Node.ELEMENT_NODE ? ancestor : ancestor.parentNode ?? ancestor;

  const walker = document.createTreeWalker(walkerRoot, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const text = node as Text;
    if (!text.data.length) continue;
    try {
      if (range.intersectsNode(text)) nodes.push(text);
    } catch {
      // intersectsNode throws for some boundary cases.
    }
  }
  return nodes;
}

function rangeFullyHasFormat(root: HTMLElement, range: Range, kind: InlineFormatId): boolean {
  const texts = getTextNodesInRange(range);
  if (texts.length === 0) {
    return Boolean(findFormatAncestor(range.startContainer, root, kind));
  }
  return texts.every((text) => findFormatAncestor(text, root, kind));
}

export function flagsForSelection(root: HTMLElement, range: Range): InlineFlags {
  if (range.collapsed) return flagsAtNode(range.startContainer, root);

  const texts = getTextNodesInRange(range);
  if (texts.length === 0) return flagsAtNode(range.startContainer, root);

  const flags = { ...emptyInlineFlags };
  for (const kind of ALL_KINDS) {
    flags[kind] = texts.every((text) => findFormatAncestor(text, root, kind));
  }
  return flags;
}

function selectNodeContents(node: Node) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(node);
  selection.removeAllRanges();
  selection.addRange(range);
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

function lastTextNode(node: Node): Text | null {
  if (node.nodeType === Node.TEXT_NODE) return node as Text;
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  let current: Node | null;
  while ((current = walker.nextNode())) last = current as Text;
  return last;
}

/** Split a format wrapper at the caret so following keystrokes are outside it. */
function exitFormatAtCaret(el: HTMLElement, range: Range) {
  const tailRange = document.createRange();
  tailRange.selectNodeContents(el);
  tailRange.setStart(range.startContainer, range.startOffset);
  const tail = tailRange.extractContents();

  if (tail.textContent) {
    const clone = el.cloneNode(false) as HTMLElement;
    clone.appendChild(tail);
    el.after(clone);
  }

  if (!el.textContent) {
    const parent = el.parentNode;
    const next = el.nextSibling;
    el.remove();
    const selection = window.getSelection();
    if (!selection || !parent) return;
    const caret = document.createRange();
    if (next) caret.setStartBefore(next);
    else caret.setStart(parent, parent.childNodes.length);
    caret.collapse(true);
    selection.removeAllRanges();
    selection.addRange(caret);
    return;
  }

  placeCaretAfter(el);
}

function caretAtEdge(el: HTMLElement, range: Range, edge: "start" | "end"): boolean {
  if (range.startContainer !== el && !el.contains(range.startContainer)) return false;
  const probe = document.createRange();
  probe.selectNodeContents(el);
  try {
    if (edge === "start") probe.setEnd(range.startContainer, range.startOffset);
    else probe.setStart(range.startContainer, range.startOffset);
  } catch {
    return false;
  }
  if (probe.toString().length > 0) return false;
  return probe.cloneContents().querySelector("br, img") == null;
}

function placeCollapsedRange(range: Range, parent: Node, before: Node | null) {
  if (before) range.setStartBefore(before);
  else range.setStart(parent, parent.childNodes.length);
  range.collapse(true);
}

/** Move a collapsed range out of a format element, splitting it when the caret is in the middle. */
function splitFormatHostAtCaret(el: HTMLElement, range: Range, kind: InlineFormatId) {
  const parent = el.parentNode;
  if (!parent) return;

  const atStart = caretAtEdge(el, range, "start");
  const atEnd = caretAtEdge(el, range, "end");

  if (atStart && atEnd) {
    clearFormatStyle(el, kind);
    if (isFormatTag(el, kind) && (el.getAttribute("style") || el.className || el.id)) {
      const span = document.createElement("span");
      for (const attr of [...el.attributes]) span.setAttribute(attr.name, attr.value);
      el.replaceWith(span);
      range.setStart(span, 0);
      range.collapse(true);
      return;
    }
    const bareSpan = el.tagName === "SPAN" && !el.getAttribute("style") && !el.className && !el.id;
    if (isFormatTag(el, kind) || bareSpan || isFormatElement(el, kind)) {
      const next = el.nextSibling;
      el.remove();
      placeCollapsedRange(range, parent, next);
      return;
    }
    range.setStart(el, 0);
    range.collapse(true);
    return;
  }

  const tailRange = document.createRange();
  tailRange.selectNodeContents(el);
  tailRange.setStart(range.startContainer, range.startOffset);
  const tail = tailRange.extractContents();

  let after: HTMLElement | null = null;
  const tailHasContent = Boolean(tail.textContent) || tail.querySelector("br, img") != null;
  if (tailHasContent) {
    after = el.cloneNode(false) as HTMLElement;
    after.appendChild(tail);
    el.after(after);
  }

  const leftEmpty = !el.textContent && el.querySelector("br, img") == null;
  if (leftEmpty) {
    const marker = after ?? el.nextSibling;
    el.remove();
    placeCollapsedRange(range, parent, marker);
    return;
  }

  placeCollapsedRange(range, parent, after ?? el.nextSibling);
}

/** The caret is still inside the format that wrapped the extracted selection. Step outside it. */
function hoistCaretOutOfFormat(root: HTMLElement, kind: InlineFormatId, range: Range) {
  for (let guard = 0; guard < 12; guard += 1) {
    const host = findFormatAncestor(range.startContainer, root, kind);
    if (!host) return;
    splitFormatHostAtCaret(host, range, kind);
  }
}

function dropEmptyFormatTags(root: HTMLElement) {
  for (const el of [...root.querySelectorAll("b, strong, i, em, u, s, strike, del, span")]) {
    if (el.textContent || el.querySelector("br, img")) continue;
    if (el.tagName === "SPAN" && (el.getAttribute("style") || el.className || el.id)) continue;
    el.remove();
  }
}

function selectInserted(first: Node, last: Node) {
  const selection = window.getSelection();
  if (!selection || !first.parentNode || !last.parentNode) return;
  const restored = document.createRange();
  restored.setStartBefore(first);
  restored.setEndAfter(last);
  selection.removeAllRanges();
  selection.addRange(restored);
}

function toggleFormatOnRange(root: HTMLElement, kind: InlineFormatId, range: Range) {
  const turningOff = rangeFullyHasFormat(root, range, kind);
  const contents = range.extractContents();
  stripFormatFromTree(contents, kind);

  if (turningOff) hoistCaretOutOfFormat(root, kind, range);

  if (turningOff) {
    const first = contents.firstChild;
    const last = contents.lastChild;
    if (first && last) {
      range.insertNode(contents);
      dropEmptyFormatTags(root);
      selectInserted(first, last);
    }
    return;
  }

  const wrapper = document.createElement(FORMAT_TAG[kind]);
  wrapper.appendChild(contents);
  range.insertNode(wrapper);
  selectNodeContents(wrapper);
}

export function insertTextWithFlags(
  root: HTMLElement,
  text: string,
  flags: InlineFlags,
  paint: TypingPaint = emptyTypingPaint,
) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;

  let range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return;

  if (range.collapsed) exitUnwantedInline(root, flags, paint);
  range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return;

  range.deleteContents();

  const at = flagsAtNode(range.startContainer, root);
  const atPaint = paintAtNode(range.startContainer, root);
  let node: Node = document.createTextNode(text);
  for (const kind of ["strikethrough", "underline", "italic", "bold"] as InlineFormatId[]) {
    if (!flags[kind] || at[kind]) continue;
    const el = document.createElement(FORMAT_TAG[kind]);
    el.appendChild(node);
    node = el;
  }
  if (paint.code && !atPaint.code) {
    const el = document.createElement("code");
    el.appendChild(node);
    node = el;
  }
  if (paint.background && atPaint.background !== paint.background) {
    const el = document.createElement("span");
    el.style.backgroundColor = paint.background;
    el.appendChild(node);
    node = el;
  }
  if (paint.color && atPaint.color !== paint.color) {
    const el = document.createElement("span");
    el.style.color = paint.color;
    el.appendChild(node);
    node = el;
  }
  if (paint.plain && styledBlockAncestor(range.startContainer, root)) {
    const el = document.createElement("span");
    el.className = "composer-type-default";
    el.appendChild(node);
    node = el;
  }

  range.insertNode(node);

  const textNode = lastTextNode(node);
  const caret = document.createRange();
  if (textNode) {
    caret.setStart(textNode, textNode.data.length);
  } else {
    caret.setStartAfter(node);
  }
  caret.collapse(true);
  selection.removeAllRanges();
  selection.addRange(caret);
}

function styledBlockAncestor(node: Node, root: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null =
    node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  while (el && el !== root) {
    const tag = el.tagName;
    if (
      tag === "H1" ||
      tag === "H2" ||
      tag === "H3" ||
      tag === "H4" ||
      tag === "H5" ||
      tag === "H6" ||
      tag === "BLOCKQUOTE" ||
      tag === "PRE"
    ) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

function findTagAncestor(node: Node, root: HTMLElement, tag: string): HTMLElement | null {
  let el: HTMLElement | null =
    node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  while (el && el !== root) {
    if (el.tagName === tag) return el;
    el = el.parentElement;
  }
  return null;
}

function inlineColorOf(el: HTMLElement): string | null {
  return cssColorToHex(el.style.color) ?? cssColorToHex(el.getAttribute("color") ?? "");
}

function inlineBackgroundOf(el: HTMLElement): string | null {
  return cssColorToHex(el.style.backgroundColor) ?? cssColorToHex(el.style.background);
}

function findColorAncestor(node: Node, root: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null =
    node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  while (el && el !== root) {
    if (inlineColorOf(el)) return el;
    el = el.parentElement;
  }
  return null;
}

function findBackgroundAncestor(node: Node, root: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null =
    node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  while (el && el !== root) {
    if (inlineBackgroundOf(el)) return el;
    el = el.parentElement;
  }
  return null;
}

export function paintAtNode(node: Node, root: HTMLElement): TypingPaint {
  const colorEl = findColorAncestor(node, root);
  const bgEl = findBackgroundAncestor(node, root);
  const code = Boolean(findTagAncestor(node, root, "CODE"));
  const host = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  return {
    color: colorEl ? inlineColorOf(colorEl) : null,
    background: bgEl ? inlineBackgroundOf(bgEl) : null,
    code,
    plain: Boolean(host?.closest?.(".composer-type-default")),
  };
}

export function exitUnwantedInline(root: HTMLElement, flags: InlineFlags, paint: TypingPaint) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  let range = selection.getRangeAt(0);
  if (!range.collapsed || !root.contains(range.commonAncestorContainer)) return;

  for (const kind of ALL_KINDS) {
    if (flags[kind]) continue;
    const ancestor = findFormatAncestor(range.startContainer, root, kind);
    if (!ancestor) continue;
    exitFormatAtCaret(ancestor, range);
    if (!selection.rangeCount) return;
    range = selection.getRangeAt(0);
  }

  if (!paint.code) {
    const code = findTagAncestor(range.startContainer, root, "CODE");
    if (code && !code.closest("pre")) {
      exitFormatAtCaret(code, range);
      if (!selection.rangeCount) return;
      range = selection.getRangeAt(0);
    }
  }

  if (!paint.color) {
    const el = findColorAncestor(range.startContainer, root);
    if (el) {
      exitFormatAtCaret(el, range);
      if (!selection.rangeCount) return;
      range = selection.getRangeAt(0);
    }
  }

  if (!paint.background) {
    const el = findBackgroundAncestor(range.startContainer, root);
    if (el) {
      exitFormatAtCaret(el, range);
      if (!selection.rangeCount) return;
      range = selection.getRangeAt(0);
    }
  }
}

/** Reset typing to body: keep existing runs, split so following keystrokes are default. */
export function clearTypingFormatting(root: HTMLElement) {
  exitUnwantedInline(root, { ...emptyInlineFlags }, { ...emptyTypingPaint, plain: true });
}

function paintHost(node: Node, root: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  let host: HTMLElement | null = null;
  while (el && el !== root) {
    if (el.tagName === "CODE" || inlineColorOf(el) || inlineBackgroundOf(el)) host = el;
    el = el.parentElement;
  }
  return host;
}

/** Drop color, highlight, and code on the selection, or on the run the caret is in. */
export function clearActivePaint(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return;

  if (range.collapsed) {
    const host = paintHost(range.startContainer, root);
    if (!host) {
      clearTypingFormatting(root);
      return;
    }
    const around = document.createRange();
    around.selectNode(host);
    selection.removeAllRanges();
    selection.addRange(around);
  }

  applyInlineCode(root, false);
  applyForeground(root, null);
  applyBackground(root, null);
  clearTypingFormatting(root);
}

function restoreInsertedRange(contents: DocumentFragment) {
  const first = contents.firstChild;
  const last = contents.lastChild;
  const selection = window.getSelection();
  if (!selection || !first || !last || !first.parentNode) return;
  const restored = document.createRange();
  restored.setStartBefore(first);
  restored.setEndAfter(last);
  selection.removeAllRanges();
  selection.addRange(restored);
}

function wrapSelectionWithSpan(root: HTMLElement, style: { color?: string; backgroundColor?: string }) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (range.collapsed || !root.contains(range.commonAncestorContainer)) return;
  const contents = range.extractContents();
  const span = document.createElement("span");
  if (style.color) span.style.color = style.color;
  if (style.backgroundColor) span.style.backgroundColor = style.backgroundColor;
  span.appendChild(contents);
  range.insertNode(span);
  selectNodeContents(span);
}

function stripInlineStyle(node: Node, kind: "color" | "background") {
  for (const child of [...node.childNodes]) stripInlineStyle(child, kind);
  if (!(node instanceof HTMLElement)) return;
  if (kind === "color") {
    node.style.color = "";
    node.removeAttribute("color");
  } else {
    node.style.backgroundColor = "";
    node.style.background = "";
  }
  if (!node.getAttribute("style")) node.removeAttribute("style");
  if (!node.getAttribute("style") && node.tagName === "SPAN" && !node.className) unwrapElement(node);
}

export function applyForeground(root: HTMLElement, hex: string | null) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (range.collapsed || !root.contains(range.commonAncestorContainer)) return;
  if (!hex) {
    const contents = range.extractContents();
    stripInlineStyle(contents, "color");
    range.insertNode(contents);
    restoreInsertedRange(contents);
    return;
  }
  wrapSelectionWithSpan(root, { color: hex });
}

export function applyBackground(root: HTMLElement, hex: string | null) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (range.collapsed || !root.contains(range.commonAncestorContainer)) return;
  if (!hex) {
    const contents = range.extractContents();
    stripInlineStyle(contents, "background");
    range.insertNode(contents);
    restoreInsertedRange(contents);
    return;
  }
  wrapSelectionWithSpan(root, { backgroundColor: hex });
}

export function applyInlineCode(root: HTMLElement, on: boolean) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return;
  if (range.collapsed) {
    if (!on) {
      const code = findTagAncestor(range.startContainer, root, "CODE");
      if (code && !code.closest("pre")) exitFormatAtCaret(code, range);
    }
    return;
  }
  if (!on) {
    const contents = range.extractContents();
    for (const child of [...contents.querySelectorAll("code")]) unwrapElement(child);
    range.insertNode(contents);
    restoreInsertedRange(contents);
    return;
  }
  const contents = range.extractContents();
  const code = document.createElement("code");
  code.appendChild(contents);
  range.insertNode(code);
  selectNodeContents(code);
}

export function toggleInlineFormat(root: HTMLElement, kind: InlineFormatId, pending: InlineFlags): InlineFlags {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return pending;

  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return pending;

  if (!range.collapsed) {
    toggleFormatOnRange(root, kind, range);
    const nextSel = window.getSelection();
    if (!nextSel?.rangeCount) return pending;
    const nextRange = nextSel.getRangeAt(0);
    if (!root.contains(nextRange.commonAncestorContainer)) return pending;
    return nextRange.collapsed ? flagsAtNode(nextRange.startContainer, root) : flagsForSelection(root, nextRange);
  }

  const next = { ...pending, [kind]: !pending[kind] };

  if (!next[kind]) {
    const ancestor = findFormatAncestor(range.startContainer, root, kind);
    if (ancestor) exitFormatAtCaret(ancestor, range);
  }

  return next;
}

const BLOCK_TAG = /^(p|div|h[1-6]|blockquote|pre|li)$/i;

function findEditableBlock(node: Node, root: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  while (el && el !== root) {
    if (BLOCK_TAG.test(el.tagName)) return el;
    el = el.parentElement;
  }
  return null;
}

function textOffsetWithin(root: HTMLElement, range: Range): number {
  if (root !== range.startContainer && !root.contains(range.startContainer)) return 0;
  const pre = document.createRange();
  pre.selectNodeContents(root);
  try {
    pre.setEnd(range.startContainer, range.startOffset);
  } catch {
    return 0;
  }
  return pre.toString().length;
}

function placeCaretAtTextOffset(root: HTMLElement, offset: number) {
  const selection = window.getSelection();
  if (!selection) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let left = Math.max(0, offset);
  let text: Text | null = null;
  let current: Node | null;
  while ((current = walker.nextNode())) {
    text = current as Text;
    if (left <= text.length) {
      const range = document.createRange();
      range.setStart(text, left);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    left -= text.length;
  }
  const range = document.createRange();
  if (text) range.setStart(text, text.length);
  else {
    range.selectNodeContents(root);
    range.collapse(true);
  }
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Turn the caret's block into `tag` so the next characters use that size. */
export function applyBlockTag(root: HTMLElement, tag: string) {
  const selection = window.getSelection();
  if (!selection) return;
  if (!selection.rangeCount) {
    const range = document.createRange();
    range.selectNodeContents(root);
    range.collapse(true);
    selection.addRange(range);
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return;

  const block = findEditableBlock(range.startContainer, root);
  if (!block) {
    const el = document.createElement(tag);
    const offset = textOffsetWithin(root, range);
    while (root.firstChild) el.appendChild(root.firstChild);
    if (!el.firstChild) el.appendChild(document.createElement("br"));
    root.appendChild(el);
    placeCaretAtTextOffset(el, offset);
    return;
  }

  if (block.tagName.toLowerCase() === tag.toLowerCase()) return;
  const offset = textOffsetWithin(block, range);
  const next = document.createElement(tag);
  while (block.firstChild) next.appendChild(block.firstChild);
  if (!next.firstChild) next.appendChild(document.createElement("br"));
  block.replaceWith(next);
  placeCaretAtTextOffset(next, offset);
}

export function caretAnchor(range: Range) {
  return { node: range.startContainer, offset: range.startOffset };
}

export function sameCaretAnchor(
  range: Range,
  anchor: { node: Node; offset: number } | null,
): boolean {
  return Boolean(anchor && range.collapsed && range.startContainer === anchor.node && range.startOffset === anchor.offset);
}
