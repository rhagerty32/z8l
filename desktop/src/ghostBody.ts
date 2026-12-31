/**
 * Live-typing ghost body: the streamed draft rendered in the exact DOM and
 * classes of a sent message (`.bubble > .message-clamp > .bubble-body.is-html`),
 * so the only visual change when the message lands is opacity. The ghost
 * wrapper dims the body; this module owns the body's children and reconciles
 * each streamed frame against the previous one word by word, the way inline
 * dictation does in the composer:
 *
 * - Unchanged words keep their DOM nodes, so they never re-animate.
 * - New words fade/blur in (380ms, from opacity 0 / blur(4px), matching
 *   `composer-dictation-inline-in`).
 * - A partial word that grows ("hell" -> "hello") keeps its node and its
 *   already-shown prefix; only the new suffix fades in. Shrinking wraps
 *   only the removed suffix as leaving.
 * - Deleted words/blocks fade/blur out in place first, keeping their
 *   layout, and are removed after the fade; the typing row's measured
 *   height transition then slides the thread closed. Height never jumps
 *   in the same frame as a deletion.
 *
 * Rich structure (divs, lists, quotes, links, emphasis) is reconciled
 * recursively: an element whose tag/attributes survive a frame is kept
 * and its children are diffed, so appending a line or a list item does
 * not re-animate the lines above it.
 *
 * Input HTML must already be sanitized (sanitizeStreamHtml); this module
 * never introduces markup of its own beyond word/caret decoration spans.
 */

/** Word enter/leave duration. Matches the dictation word fade. */
export const GHOST_WORD_MS = 380;

export type GhostReconcileOptions = {
  /** Reduced motion: deletions leave immediately, nothing animates. */
  reducedMotion?: boolean;
  /** Called after a leaving node is finally removed (layout changed). */
  onLayoutChange?: () => void;
  /** Timer injection for tests. Defaults to window.setTimeout. */
  schedule?: (fn: () => void, ms: number) => void;
};

type UnitKind = "word" | "space" | "element";

type Unit = {
  kind: UnitKind;
  /** Diff identity: exact word/space text, or element tag+attributes. */
  key: string;
  /** Live DOM node (current side) or parsed node (next side). */
  node: Node;
  /** Word/space text; empty for elements. */
  text: string;
};

const WORD_ATTR = "data-ghost-word";
const LEAVING_ATTR = "data-ghost-leaving";

function isLeaving(node: Node): boolean {
  return node instanceof Element && node.hasAttribute(LEAVING_ATTR);
}

function isWordSpan(node: Node): node is HTMLElement {
  return node instanceof Element && node.hasAttribute(WORD_ATTR);
}

/** Text of a word span excluding any leaving suffix still fading inside it. */
function liveWordText(span: Element): string {
  let text = "";
  for (const child of Array.from(span.childNodes)) {
    if (isLeaving(child)) continue;
    text += child.textContent ?? "";
  }
  return text;
}

function elementKey(el: Element): string {
  const attrs = Array.from(el.attributes)
    .filter((attr) => attr.name !== "class" || !attr.value.includes("bubble-ghost"))
    .map((attr) => `${attr.name}=${attr.value}`)
    .sort()
    .join(" ");
  return `el:${el.tagName.toLowerCase()} ${attrs}`;
}

/** Word/space tokens, preserving exact spacing (same split as dictation). */
function tokens(text: string): string[] {
  return text.match(/\s+|\S+/g) ?? [];
}

function isSpaceToken(token: string): boolean {
  return /^\s+$/.test(token);
}

/**
 * Split any multi-token text node in `parent` so every child maps to one
 * diff unit. Word spans and elements are already single units; bare text
 * only appears if something else wrote into the body.
 */
function normalizeTextNodes(parent: Node): void {
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType !== 3) continue; // text
    const parts = tokens(child.textContent ?? "");
    if (parts.length <= 1) continue;
    const doc = parent.ownerDocument!;
    for (const part of parts) parent.insertBefore(doc.createTextNode(part), child);
    parent.removeChild(child);
  }
}

/** Diff units for the live DOM under `parent`, skipping leaving nodes. */
function currentUnits(parent: Node): Unit[] {
  normalizeTextNodes(parent);
  const units: Unit[] = [];
  for (const child of Array.from(parent.childNodes)) {
    if (isLeaving(child)) continue;
    if (child.nodeType === 3) {
      const text = child.textContent ?? "";
      if (!text) continue;
      units.push({
        kind: isSpaceToken(text) ? "space" : "word",
        key: `${isSpaceToken(text) ? "s" : "w"}:${text}`,
        node: child,
        text,
      });
    } else if (isWordSpan(child)) {
      const text = liveWordText(child);
      units.push({ kind: "word", key: `w:${text}`, node: child, text });
    } else if (child instanceof Element) {
      units.push({ kind: "element", key: elementKey(child), node: child, text: "" });
    }
  }
  return units;
}

/** Diff units for a parsed next frame under `parent`. */
function nextUnits(parent: Node): Unit[] {
  const units: Unit[] = [];
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === 3) {
      for (const token of tokens(child.textContent ?? "")) {
        units.push({
          kind: isSpaceToken(token) ? "space" : "word",
          key: `${isSpaceToken(token) ? "s" : "w"}:${token}`,
          node: child,
          text: token,
        });
      }
    } else if (child instanceof Element) {
      units.push({ kind: "element", key: elementKey(child), node: child, text: "" });
    }
  }
  return units;
}

function wordSpan(doc: Document, text: string, entering: boolean): HTMLSpanElement {
  const span = doc.createElement("span");
  span.setAttribute(WORD_ATTR, "");
  span.className = entering ? "bubble-ghost-word is-entering" : "bubble-ghost-word";
  span.textContent = text;
  return span;
}

/**
 * Build a live node for a next-frame unit. Words inside a new element fade
 * in individually; an element with no words of its own (a break, an empty
 * line) fades as a whole so its height still arrives softly.
 */
function buildUnit(doc: Document, unit: Unit): Node {
  if (unit.kind === "word") return wordSpan(doc, unit.text, true);
  if (unit.kind === "space") return doc.createTextNode(unit.text);
  const source = unit.node as Element;
  const el = doc.createElement(source.tagName.toLowerCase());
  for (const attr of Array.from(source.attributes)) el.setAttribute(attr.name, attr.value);
  let hasWord = false;
  for (const child of nextUnits(source)) {
    if (child.kind === "word") hasWord = true;
    el.appendChild(buildUnit(doc, child));
  }
  if (!hasWord && !(source.textContent ?? "").trim()) {
    el.classList.add("bubble-ghost-word", "is-entering");
  }
  return el;
}

function markLeaving(node: Node, options: GhostReconcileOptions): void {
  if (options.reducedMotion) {
    node.parentNode?.removeChild(node);
    return;
  }
  if (node instanceof Element) {
    node.setAttribute(LEAVING_ATTR, "");
    node.classList.remove("is-entering");
    node.classList.add("bubble-ghost-word", "is-leaving");
  }
  const schedule =
    options.schedule ?? ((fn: () => void, ms: number) => void setTimeout(fn, ms));
  schedule(() => {
    node.parentNode?.removeChild(node);
    options.onLayoutChange?.();
  }, GHOST_WORD_MS);
}

/** Wrap `node` in a leaving span in place (partial-word shrink suffix). */
function wrapLeaving(node: Node, options: GhostReconcileOptions): void {
  const parent = node.parentNode;
  if (!parent) return;
  if (options.reducedMotion) {
    parent.removeChild(node);
    return;
  }
  const span = parent.ownerDocument!.createElement("span");
  parent.insertBefore(span, node);
  span.appendChild(node);
  markLeaving(span, options);
}

function liveTextNodes(span: Element): Text[] {
  const out: Text[] = [];
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (isLeaving(child)) continue;
      if (child.nodeType === 3) out.push(child as Text);
      else walk(child);
    }
  };
  walk(span);
  return out;
}

/**
 * Grow or shrink a partial word in place. The shown prefix keeps its nodes
 * and never re-animates; only the delta fades. A bare text node (never
 * produced by this module, but tolerated) is first wrapped as a word span.
 */
function updatePartialWord(
  parent: Node,
  unit: Unit,
  nextText: string,
  options: GhostReconcileOptions,
): void {
  const doc = parent.ownerDocument!;
  let span: HTMLElement;
  if (isWordSpan(unit.node)) {
    span = unit.node;
  } else {
    span = wordSpan(doc, unit.text, false);
    parent.insertBefore(span, unit.node);
    parent.removeChild(unit.node);
  }
  const current = liveWordText(span);
  if (nextText.length > current.length && nextText.startsWith(current)) {
    const suffix = doc.createElement("span");
    suffix.className = "bubble-ghost-word is-entering";
    suffix.textContent = nextText.slice(current.length);
    span.appendChild(suffix);
    return;
  }
  if (current.length > nextText.length && current.startsWith(nextText)) {
    let excess = current.length - nextText.length;
    for (const text of liveTextNodes(span).reverse()) {
      if (excess <= 0) break;
      if (text.length <= excess) {
        excess -= text.length;
        wrapLeaving(text, options);
      } else {
        const tail = text.splitText(text.length - excess);
        excess = 0;
        wrapLeaving(tail, options);
      }
    }
  }
}

function prefixRelated(a: Unit | undefined, b: Unit | undefined): boolean {
  if (!a || !b || a.kind !== "word" || b.kind !== "word") return false;
  if (!a.text || !b.text || a.text === b.text) return false;
  return a.text.startsWith(b.text) || b.text.startsWith(a.text);
}

function reconcileChildren(parent: Node, nextParent: Node, options: GhostReconcileOptions): void {
  const doc = parent.ownerDocument!;
  const current = currentUnits(parent);
  const next = nextUnits(nextParent);

  let prefix = 0;
  while (
    prefix < current.length &&
    prefix < next.length &&
    current[prefix]!.key === next[prefix]!.key
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < current.length - prefix &&
    suffix < next.length - prefix &&
    current[current.length - 1 - suffix]!.key === next[next.length - 1 - suffix]!.key
  ) {
    suffix += 1;
  }

  // Matched elements keep their node; diff their children recursively.
  const recurse = (at: number) => {
    const cur = current[at]!;
    const nxt = next[at]!;
    if (cur.kind === "element" && nxt.kind === "element") {
      reconcileChildren(cur.node, nxt.node, options);
    }
  };
  for (let i = 0; i < prefix; i += 1) recurse(i);
  for (let i = 0; i < suffix; i += 1) {
    const cur = current[current.length - suffix + i]!;
    const nxt = next[next.length - suffix + i]!;
    if (cur.kind === "element" && nxt.kind === "element") {
      reconcileChildren(cur.node, nxt.node, options);
    }
  }

  let oldMiddle = current.slice(prefix, current.length - suffix);
  let newMiddle = next.slice(prefix, next.length - suffix);

  // Partial-word growth/shrinkage at either edge of the changed region
  // updates in place instead of crossfading the whole word.
  if (prefixRelated(oldMiddle[0], newMiddle[0])) {
    updatePartialWord(parent, oldMiddle[0]!, newMiddle[0]!.text, options);
    oldMiddle = oldMiddle.slice(1);
    newMiddle = newMiddle.slice(1);
  }
  if (
    oldMiddle.length > 0 &&
    newMiddle.length > 0 &&
    prefixRelated(oldMiddle[oldMiddle.length - 1], newMiddle[newMiddle.length - 1])
  ) {
    updatePartialWord(
      parent,
      oldMiddle[oldMiddle.length - 1]!,
      newMiddle[newMiddle.length - 1]!.text,
      options,
    );
    oldMiddle = oldMiddle.slice(0, -1);
    newMiddle = newMiddle.slice(0, -1);
  }

  // Deletions fade out in place, keeping layout until the fade ends.
  for (const unit of oldMiddle) {
    if (unit.kind === "space") {
      unit.node.parentNode?.removeChild(unit.node);
    } else {
      markLeaving(unit.node, options);
    }
  }

  // Insertions land before the first unchanged suffix node (or at the end),
  // after any leaving nodes, so a replacement reads old-then-new while the
  // old word fades.
  const anchor = suffix > 0 ? current[current.length - suffix]!.node : null;
  for (const unit of newMiddle) {
    parent.insertBefore(buildUnit(doc, unit), anchor);
  }
}

/**
 * Reconcile the ghost body (`.bubble-body.is-html`) to the next streamed
 * frame. `html` must already be sanitized. Calling with the same frame is
 * a no-op: every word keeps its node and nothing re-animates.
 */
export function reconcileGhostBody(
  body: HTMLElement,
  html: string,
  options: GhostReconcileOptions = {},
): void {
  const template = body.ownerDocument.createElement("div");
  template.innerHTML = html;
  reconcileChildren(body, template, options);
}

/** Last live (non-leaving) text node in document order, or null. */
function lastLiveText(root: Node): Text | null {
  let found: Text | null = null;
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (isLeaving(child)) continue;
      if (child.nodeType === 3) {
        if ((child.textContent ?? "").length > 0) found = child as Text;
      } else {
        walk(child);
      }
    }
  };
  walk(root);
  return found;
}

/** Deepest last live element (for an empty trailing line), or null. */
function lastLiveElement(root: Node): Element | null {
  let found: Element | null = null;
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (isLeaving(child)) continue;
      if (child instanceof Element && child.tagName !== "BR") {
        found = child;
        walk(child);
      }
    }
  };
  walk(root);
  return found;
}

/**
 * Position the overlay caret at the end of the streamed text, exactly
 * where the composer's caret would sit: after the last character, or at
 * the start of an empty trailing line. The caret is absolutely positioned
 * inside the bubble (its offset parent), so it has zero layout impact —
 * the ghost's box is identical to the sent message's, caret or not.
 * Returns false when there is nothing to point at (caret hidden).
 */
export function positionGhostCaret(body: HTMLElement, caret: HTMLElement): boolean {
  const bubble = caret.offsetParent as HTMLElement | null;
  if (!bubble) return false;
  const bubbleRect = bubble.getBoundingClientRect();
  const bodyStyle = body.ownerDocument.defaultView?.getComputedStyle(body);
  const fontSize = bodyStyle ? parseFloat(bodyStyle.fontSize) || 14 : 14;
  // The composer editor runs at line-height 1.2 so its caret matches the
  // font box; the ghost caret keeps that height inside the body's 1.55.
  const caretHeight = Math.round(fontSize * 1.2 * 10) / 10;

  const place = (x: number, lineTop: number, lineHeight: number) => {
    caret.style.left = `${x - bubbleRect.left + 1}px`;
    caret.style.top = `${lineTop - bubbleRect.top + (lineHeight - caretHeight) / 2}px`;
    caret.style.height = `${caretHeight}px`;
    caret.style.visibility = "visible";
  };

  const text = lastLiveText(body);
  if (text) {
    // A trailing break/empty line after the last text moves the caret to
    // the next line's start, like pressing Enter in the composer.
    const trailing = lastLiveElement(body);
    const textParent = text.parentElement;
    const emptyTail =
      trailing &&
      trailing !== body &&
      !(trailing.textContent ?? "").trim() &&
      textParent &&
      !trailing.contains(text) &&
      (trailing.compareDocumentPosition(text) & 2) !== 0; /* text precedes trailing */

    if (emptyTail && trailing) {
      const rect = trailing.getBoundingClientRect();
      const lineHeight = bodyStyle ? parseFloat(bodyStyle.lineHeight) || fontSize * 1.55 : fontSize * 1.55;
      place(rect.left, rect.top, Math.max(rect.height, lineHeight));
      return true;
    }
    const range = body.ownerDocument.createRange();
    // Measure the last character; a collapsed range at a block end has no
    // rect in some engines. Trailing spaces measure as their own width,
    // which is where the composer caret sits too.
    range.setStart(text, Math.max(0, text.length - 1));
    range.setEnd(text, text.length);
    const rects = range.getClientRects();
    const rect = rects[rects.length - 1];
    if (rect && (rect.width > 0 || rect.height > 0)) {
      place(rect.right, rect.top, rect.height);
      return true;
    }
  }

  const element = lastLiveElement(body);
  if (element && element !== body) {
    const rect = element.getBoundingClientRect();
    const lineHeight = bodyStyle ? parseFloat(bodyStyle.lineHeight) || fontSize * 1.55 : fontSize * 1.55;
    place(rect.left, rect.top, Math.max(rect.height, lineHeight));
    return true;
  }
  caret.style.visibility = "hidden";
  return false;
}
