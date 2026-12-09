/** Insert or update an <a> in the composer: selected text plus a URL, or both typed in. */

const BLOCKED_SCHEME = /^(javascript|data|vbscript):/i;

export function normalizeLinkHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (BLOCKED_SCHEME.test(trimmed)) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (trimmed.startsWith("#") || trimmed.startsWith("/")) return trimmed;
  return `https://${trimmed}`;
}

function findLinkAncestor(node: Node, root: HTMLElement): HTMLAnchorElement | null {
  let el: HTMLElement | null = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  while (el && el !== root) {
    if (el.tagName === "A") return el as HTMLAnchorElement;
    el = el.parentElement;
  }
  return null;
}

function selectionIn(root: HTMLElement): Range | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (root !== range.commonAncestorContainer && !root.contains(range.commonAncestorContainer)) return null;
  return range;
}

function selectNodeContents(node: Node) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(node);
  selection.removeAllRanges();
  selection.addRange(range);
}

export type ComposerLinkDraft = { text: string; href: string };

/** Prefill the link popover from the caret, a highlight, or an existing <a>. */
export function selectionLinkDraft(root: HTMLElement): ComposerLinkDraft {
  const range = selectionIn(root);
  if (!range) return { text: "", href: "" };
  const link = findLinkAncestor(range.commonAncestorContainer, root);
  if (link) {
    return { text: link.textContent ?? "", href: link.getAttribute("href") ?? "" };
  }
  return { text: range.collapsed ? "" : range.toString(), href: "" };
}

function unwrapElement(el: HTMLElement) {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  parent.removeChild(el);
}

/** Wrap the highlight (or insert typed text) as a link. Empty href unwraps an existing link. */
export function applyComposerLink(root: HTMLElement, href: string, text: string): boolean {
  const range = selectionIn(root);
  const selection = window.getSelection();
  if (!range || !selection) return false;

  const existing = findLinkAncestor(range.commonAncestorContainer, root);
  const normalized = normalizeLinkHref(href);
  if (!normalized) {
    if (!existing) return false;
    unwrapElement(existing);
    return true;
  }

  const typed = text.trim();
  const selected = range.collapsed ? "" : range.toString();
  const display = typed || selected || normalized;

  if (existing) {
    existing.setAttribute("href", normalized);
    if (typed && typed !== (existing.textContent ?? "")) existing.textContent = typed;
    selectNodeContents(existing);
    return true;
  }

  if (!range.collapsed && !typed) {
    const contents = range.extractContents();
    const anchor = document.createElement("a");
    anchor.setAttribute("href", normalized);
    anchor.appendChild(contents);
    range.insertNode(anchor);
    selectNodeContents(anchor);
    return true;
  }

  range.deleteContents();
  const anchor = document.createElement("a");
  anchor.setAttribute("href", normalized);
  anchor.textContent = display;
  range.insertNode(anchor);
  selectNodeContents(anchor);
  return true;
}
