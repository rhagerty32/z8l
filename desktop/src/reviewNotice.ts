/** A Review Window email, read back into the card the thread shows. */

export type ReviewNoticeAction = {
  id: "looks_good" | "hold" | "send_now";
  label: string;
};

export type ReviewNotice = {
  lead: string;
  detail: string;
  rows: { label: string; value: string }[];
  body: string;
  note: string;
  actions: ReviewNoticeAction[];
};

const ACTIONS: ReviewNoticeAction[] = [
  { id: "looks_good", label: "Looks good" },
  { id: "hold", label: "Hold" },
  { id: "send_now", label: "Send now" },
];

const ROW_LABEL = /^(to|cc|bcc|subject|attachments)$/i;

function clean(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function oneLine(value: string): string {
  return clean(value).replace(/\s+/g, " ").trim();
}

function blockText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  for (const br of [...clone.querySelectorAll("br")]) br.replaceWith("\n");
  return clean(clone.textContent ?? "");
}

function dropHidden(root: Element) {
  for (const el of [...root.querySelectorAll("div, span, p")]) {
    const style = el.getAttribute("style") ?? "";
    if (/display\s*:\s*none/i.test(style) || /max-height\s*:\s*0/i.test(style)) el.remove();
  }
}

function leadAndDetail(root: Element): { lead: string; detail: string } {
  const bits = [...root.querySelectorAll("td, p, div, h1, h2")]
    .map((el) => oneLine(el.textContent ?? ""))
    .filter((text) => text.length > 0 && text.length < 220);
  const lead = bits.find((text) => /^(no action needed|waiting on reviewers)$/i.test(text)) ?? "";
  const detail =
    bits.find((text) => /^this sends automatically\b/i.test(text) || /^this sends once every reviewer\b/i.test(text)) ?? "";
  return { lead, detail };
}

function rowsFrom(root: Element): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  for (const tr of root.querySelectorAll("tr")) {
    const cells = [...tr.children].filter((cell) => cell.tagName === "TD" || cell.tagName === "TH");
    if (cells.length < 2) continue;
    const label = oneLine(cells[0]?.textContent ?? "");
    if (!ROW_LABEL.test(label)) continue;
    const value = oneLine(cells[1]?.textContent ?? "");
    if (!value) continue;
    if (rows.some((row) => row.label.toLowerCase() === label.toLowerCase())) continue;
    rows.push({ label, value });
  }
  return rows;
}

function noteFrom(root: Element): string {
  for (const el of root.querySelectorAll("td, p, div")) {
    const text = oneLine(el.textContent ?? "");
    const match = text.match(/^(.{0,120}?asked you to review this email before it goes out)\.?/i);
    if (match?.[1]) return match[1].trim();
  }
  return "";
}

function actionsFrom(root: Element): ReviewNoticeAction[] {
  const labels = new Set(
    [...root.querySelectorAll("a, button")].map((el) => oneLine(el.textContent ?? "").toLowerCase()),
  );
  return ACTIONS.filter((action) => labels.has(action.label.toLowerCase()));
}

/** Null when the message is not a Review Window notice. */
export function parseReviewNotice(html: string): ReviewNotice | null {
  const source = html.trim();
  if (!source || !/review window/i.test(source)) return null;
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(source, "text/html");
  const root = doc.body;
  if (!root) return null;
  const plain = oneLine(root.textContent ?? "");
  if (!/asked you to review/i.test(plain) && !/data-action\s*=\s*["']looks_good/i.test(source)) return null;
  dropHidden(root);
  const { lead, detail } = leadAndDetail(root);
  const rows = rowsFrom(root);
  const quote = root.querySelector(".z-quote");
  const body = quote ? blockText(quote) : "";
  const actions = actionsFrom(root);
  if (!lead && rows.length === 0 && !body) return null;
  return { lead, detail, rows, body, note: noteFrom(root), actions };
}
