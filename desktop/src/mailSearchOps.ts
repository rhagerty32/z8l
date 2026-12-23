/** Pure Gmail-style search operator helpers. No React, no IPC. */

export const HAS_VALUES: { id: string; title: string; subtitle: string }[] = [
  { id: "attachment", title: "attachment", subtitle: "Threads with a file" },
  { id: "drive", title: "drive", subtitle: "Google Drive links" },
  { id: "document", title: "document", subtitle: "Google Docs links" },
  { id: "spreadsheet", title: "spreadsheet", subtitle: "Google Sheets links" },
  { id: "presentation", title: "presentation", subtitle: "Google Slides links" },
  { id: "youtube", title: "youtube", subtitle: "YouTube videos" },
  { id: "userlabels", title: "userlabels", subtitle: "Threads with a user label" },
  { id: "nouserlabels", title: "nouserlabels", subtitle: "Threads with no user labels" },
];

export const CATEGORY_VALUES: { id: string; title: string }[] = [
  { id: "primary", title: "Primary" },
  { id: "personal", title: "Personal" },
  { id: "social", title: "Social" },
  { id: "promotions", title: "Promotions" },
  { id: "updates", title: "Updates" },
  { id: "forums", title: "Forums" },
];

const CATEGORY_IDS = CATEGORY_VALUES.map((item) => item.id);

function uniquePrefix(options: readonly string[], needle: string): string | null {
  const hits = options.filter((option) => option.startsWith(needle));
  return hits.length === 1 ? hits[0]! : null;
}

export function normalizeCategory(value: string): "primary" | "social" | "promotions" | "updates" | "forums" | null {
  const needle = value.trim().toLowerCase();
  if (!needle) return null;
  const id = uniquePrefix(CATEGORY_IDS, needle);
  if (id === "personal" || id === "primary") return "primary";
  if (id === "social" || id === "promotions" || id === "updates" || id === "forums") return id;
  return null;
}

function htmlIncludes(html: string, needle: string): boolean {
  return html.toLowerCase().includes(needle);
}

export function htmlHasDrive(html: string): boolean {
  return htmlIncludes(html, "drive.google.com");
}

export function htmlHasDocument(html: string): boolean {
  return htmlIncludes(html, "docs.google.com/document");
}

export function htmlHasSpreadsheet(html: string): boolean {
  return htmlIncludes(html, "docs.google.com/spreadsheets");
}

export function htmlHasPresentation(html: string): boolean {
  return htmlIncludes(html, "docs.google.com/presentation");
}

export function htmlHasYoutube(html: string): boolean {
  const lower = html.toLowerCase();
  return lower.includes("youtube.com") || lower.includes("youtu.be");
}

export function messageHtml(message: { htmlBody?: string; rawHtmlBody?: string; body?: string }): string {
  return message.htmlBody || message.rawHtmlBody || message.body || "";
}

function tokensOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0);
}

function phraseStarts(haystack: string[], phrase: string[]): number[] {
  if (phrase.length === 0 || haystack.length < phrase.length) return [];
  const starts: number[] = [];
  for (let i = 0; i <= haystack.length - phrase.length; i++) {
    if (phrase.every((token, offset) => haystack[i + offset] === token)) starts.push(i);
  }
  return starts;
}

function spanGap(leftStart: number, leftLen: number, rightStart: number, rightLen: number): number {
  const leftEnd = leftStart + leftLen;
  const rightEnd = rightStart + rightLen;
  if (leftEnd <= rightStart) return rightStart - leftEnd;
  if (rightEnd <= leftStart) return leftStart - rightEnd;
  return 0;
}

export function aroundMatch(text: string, left: string, right: string, distance: number): boolean {
  if (!Number.isFinite(distance) || distance < 0) return false;
  const haystack = tokensOf(text);
  const leftTokens = tokensOf(left);
  const rightTokens = tokensOf(right);
  if (leftTokens.length === 0 || rightTokens.length === 0) return false;
  const leftStarts = phraseStarts(haystack, leftTokens);
  const rightStarts = phraseStarts(haystack, rightTokens);
  for (const leftStart of leftStarts) {
    for (const rightStart of rightStarts) {
      if (spanGap(leftStart, leftTokens.length, rightStart, rightTokens.length) <= distance) return true;
    }
  }
  return false;
}

const AROUND_QUERY =
  /^\s*(?:"([^"]+)"|(\S+))\s+around\s+(\d+)\s+(?:"([^"]+)"|(\S+))\s*$/i;

export function parseAroundQuery(query: string): { left: string; right: string; distance: number } | null {
  const match = AROUND_QUERY.exec(query);
  if (!match) return null;
  const left = (match[1] ?? match[2] ?? "").trim();
  const right = (match[4] ?? match[5] ?? "").trim();
  const distance = Number(match[3]);
  if (!left || !right || !Number.isFinite(distance)) return null;
  return { left, right, distance };
}

function includesNeedle(value: string | undefined, needle: string): boolean {
  const haystack = value?.trim().toLowerCase() ?? "";
  const find = needle.trim().toLowerCase();
  if (!haystack || !find) return false;
  return haystack.includes(find);
}

export function listIdMatches(listId: string | undefined, needle: string): boolean {
  return includesNeedle(listId, needle);
}

export function deliveredToMatches(deliveredTo: string | undefined, needle: string): boolean {
  return includesNeedle(deliveredTo, needle);
}

function normalizeRfc(value: string): string {
  return value.trim().replace(/^<+|>+$/g, "").trim().toLowerCase();
}

export function rfcMessageIdMatches(rfc: string | undefined, needle: string): boolean {
  if (!rfc) return false;
  const id = normalizeRfc(rfc);
  const find = normalizeRfc(needle);
  if (!id || !find) return false;
  return id === find;
}
