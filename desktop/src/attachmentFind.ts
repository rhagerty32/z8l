/**
 * Find inside an open attachment: match a query against the text the viewer is showing, then wrap
 * each match in a mark. Marks are built from the flat text of the subtree, so a phrase split across
 * PDF text-layer spans or Word runs still matches.
 */

export type PageHit = { page: number; occurrence: number };

const FIND_LIMIT = 20_000;

type Slice = { node: Text; start: number; end: number };

type LocalRange = { node: Text; start: number; end: number; match: number };

/** Case-insensitive hits, one per page, in reading order. `occurrence` is the nth hit on that page. */
export function pageHits(pages: readonly string[], query: string, limit = FIND_LIMIT): PageHit[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const hits: PageHit[] = [];
  for (let page = 0; page < pages.length; page++) {
    const hay = pages[page].toLowerCase();
    let from = 0;
    let occurrence = 0;
    while (from < hay.length) {
      const at = hay.indexOf(needle, from);
      if (at < 0) break;
      hits.push({ page: page + 1, occurrence });
      occurrence += 1;
      from = at + Math.max(needle.length, 1);
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}

function indexText(root: HTMLElement): { text: string; slices: Slice[] } {
  // 4 is NodeFilter.SHOW_TEXT. The numeric form works in the renderer and in tests without a global NodeFilter.
  const walker = root.ownerDocument.createTreeWalker(root, 4);
  const slices: Slice[] = [];
  let text = "";
  let offset = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement;
    if (!parent || parent.closest("script, style, mark")) continue;
    const value = node.data;
    if (!value) continue;
    slices.push({ node, start: offset, end: offset + value.length });
    text += value;
    offset += value.length;
  }
  return { text, slices };
}

function localRanges(slices: Slice[], start: number, end: number, match: number): LocalRange[] {
  const out: LocalRange[] = [];
  for (const slice of slices) {
    if (slice.end <= start || slice.start >= end) continue;
    const localStart = Math.max(start, slice.start) - slice.start;
    const localEnd = Math.min(end, slice.end) - slice.start;
    if (localEnd > localStart) out.push({ node: slice.node, start: localStart, end: localEnd, match });
  }
  return out;
}

/**
 * Highlight `query` inside `root`. `current` is the match to mark as the one you're on, or -1 for
 * none. Returns how many matches were highlighted. An empty query clears highlights.
 */
export function paintFind(root: HTMLElement, query: string, current: number): number {
  clearFind(root);
  const needle = query.trim();
  if (!needle) return 0;
  const { text, slices } = indexText(root);
  const hay = text.toLowerCase();
  const folded = needle.toLowerCase();
  const byNode = new Map<Text, LocalRange[]>();
  let match = 0;
  let from = 0;
  while (from < hay.length && match < FIND_LIMIT) {
    const at = hay.indexOf(folded, from);
    if (at < 0) break;
    for (const range of localRanges(slices, at, at + needle.length, match)) {
      const list = byNode.get(range.node);
      if (list) list.push(range);
      else byNode.set(range.node, [range]);
    }
    match += 1;
    from = at + Math.max(needle.length, 1);
  }
  const doc = root.ownerDocument;
  for (const [node, ranges] of byNode) {
    const parent = node.parentNode;
    if (!parent) continue;
    ranges.sort((a, b) => a.start - b.start);
    const original = node.data;
    const frag = doc.createDocumentFragment();
    let cursor = 0;
    for (const range of ranges) {
      if (range.start < cursor) continue;
      if (range.start > cursor) frag.append(doc.createTextNode(original.slice(cursor, range.start)));
      const mark = doc.createElement("mark");
      mark.className = range.match === current ? "attach-find-hit is-current" : "attach-find-hit";
      mark.textContent = original.slice(range.start, range.end);
      frag.append(mark);
      cursor = range.end;
    }
    if (cursor < original.length) frag.append(doc.createTextNode(original.slice(cursor)));
    parent.replaceChild(frag, node);
  }
  return match;
}

export function clearFind(root: HTMLElement): void {
  const marks = root.querySelectorAll("mark.attach-find-hit");
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}
