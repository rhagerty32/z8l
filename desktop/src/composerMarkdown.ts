export type MarkdownFormatOptions = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
};

type DelimSpec = {
  open: string;
  close: string;
  commands: string[];
  enabled: (options: MarkdownFormatOptions) => boolean;
};

const DELIM_SPECS: DelimSpec[] = [
  {
    open: "***",
    close: "***",
    commands: ["bold", "italic"],
    enabled: (o) => o.bold && o.italic,
  },
  {
    open: "**",
    close: "**",
    commands: ["bold"],
    enabled: (o) => o.bold,
  },
  {
    open: "__",
    close: "__",
    commands: ["underline"],
    enabled: (o) => o.underline,
  },
  {
    open: "~~",
    close: "~~",
    commands: ["strikeThrough"],
    enabled: (o) => o.strikethrough,
  },
];

const COMMAND_TAG: Record<string, string> = {
  bold: "b",
  italic: "i",
  underline: "u",
  strikeThrough: "s",
};

function peelItalicLayer(
  s: string,
  options: MarkdownFormatOptions,
): { rest: string; commands: string[] } | null {
  if (!options.italic) return null;
  if (s.length < 3) return null;
  if (!s.startsWith("*") || s.startsWith("**")) return null;
  if (!s.endsWith("*") || s.endsWith("**")) return null;

  const middle = s.slice(1, -1);
  if (!middle || middle.includes("*")) return null;

  return { rest: middle, commands: ["italic"] };
}

function peelDelimiterLayer(
  s: string,
  options: MarkdownFormatOptions,
): { rest: string; commands: string[] } | null {
  const specs = DELIM_SPECS.filter((spec) => spec.enabled(options)).sort(
    (a, b) => b.open.length - a.open.length,
  );

  for (const spec of specs) {
    if (s.length < spec.open.length + spec.close.length + 1) continue;
    if (!s.startsWith(spec.open) || !s.endsWith(spec.close)) continue;

    const rest = s.slice(spec.open.length, s.length - spec.close.length);
    if (!rest) continue;

    return { rest, commands: spec.commands };
  }

  return peelItalicLayer(s, options);
}

type ParsedShortcut = {
  inner: string;
  commands: string[];
};

function parseNestedShortcut(
  s: string,
  options: MarkdownFormatOptions,
): ParsedShortcut | null {
  const layers: string[][] = [];
  let current = s;

  while (true) {
    const peeled = peelDelimiterLayer(current, options);
    if (!peeled) break;
    layers.push(peeled.commands);
    current = peeled.rest;
  }

  if (layers.length === 0 || !current) return null;

  return { inner: current, commands: layers.reverse().flat() };
}

/** Unclosed opener at the end of prefix — inner pairs must wait. */
export function hasUnclosedOpener(prefix: string): boolean {
  return (
    prefix.endsWith("***") ||
    prefix.endsWith("**") ||
    prefix.endsWith("__") ||
    prefix.endsWith("~~") ||
    (prefix.endsWith("*") && !prefix.endsWith("**"))
  );
}

export function findMarkdownShortcut(
  before: string,
  options: MarkdownFormatOptions,
): (ParsedShortcut & { matchLen: number }) | null {
  let best: (ParsedShortcut & { matchLen: number }) | null = null;

  for (let start = 0; start < before.length; start++) {
    const prefix = before.slice(0, start);
    if (hasUnclosedOpener(prefix)) continue;

    const candidate = before.slice(start);
    const parsed = parseNestedShortcut(candidate, options);
    if (!parsed) continue;

    const matchLen = candidate.length;
    if (!best || matchLen > best.matchLen) {
      best = { ...parsed, matchLen };
    }
  }

  return best;
}

function textNodeAtCursor(root: HTMLElement): { node: Text; offset: number } | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return null;

  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return null;
  if (range.startContainer.nodeType !== Node.TEXT_NODE) return null;

  return { node: range.startContainer as Text, offset: range.startOffset };
}

function wrapWithCommands(text: string, commands: string[]): Node {
  let node: Node = document.createTextNode(text);
  for (const command of commands) {
    const tag = COMMAND_TAG[command];
    if (!tag) continue;
    const el = document.createElement(tag);
    el.appendChild(node);
    node = el;
  }
  return node;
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

/**
 * Convert a completed delimiter run at the caret into nested semantic tags.
 * Inner pairs inside an unclosed outer pair are left as text until the outer closes.
 */
export function tryMarkdownShortcut(
  root: HTMLElement,
  options: MarkdownFormatOptions,
): boolean {
  const at = textNodeAtCursor(root);
  if (!at) return false;

  const before = at.node.data.slice(0, at.offset);
  const match = findMarkdownShortcut(before, options);
  if (!match) return false;

  const start = at.offset - match.matchLen;
  const selection = window.getSelection();
  if (!selection) return false;

  const deleteRange = document.createRange();
  deleteRange.setStart(at.node, start);
  deleteRange.setEnd(at.node, at.offset);
  deleteRange.deleteContents();

  const wrapped = wrapWithCommands(match.inner, match.commands);
  deleteRange.insertNode(wrapped);
  placeCaretAfter(wrapped);
  return true;
}
