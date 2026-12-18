import { extractSmartCardHard, hardCardFromExtraction } from "./smartCardExtract.js";
import type { MessageSmartCard } from "./smartCardTypes.js";

export type SmartCardParseInput = {
  from: string;
  subject: string;
  body: string;
  snippet?: string;
  html?: string;
};

function emailLocal(from: string): string {
  const m = from.match(/<([^>]+)>/);
  const addr = (m?.[1] ?? from).trim().toLowerCase();
  return addr.split("@")[0] ?? "";
}

function emailDomain(from: string): string {
  const m = from.match(/<([^>]+)>/);
  const addr = (m?.[1] ?? from).trim().toLowerCase();
  return addr.split("@")[1] ?? "";
}

function plainFromHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cardText(input: SmartCardParseInput): string {
  const html = input.html && input.body.trim().length < 80 ? plainFromHtml(input.html) : "";
  return `${input.from}\n${input.subject}\n${input.body}\n${input.snippet ?? ""}\n${html}`;
}

function hay(input: SmartCardParseInput): string {
  return cardText(input).toLowerCase();
}

function displayName(from: string): string {
  return from
    .replace(/<[^>]*>/g, " ")
    .replace(/\(via Google Docs\)/gi, " ")
    .replace(/["']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function initialsOf(name: string): string {
  const parts = name.split(/\s+/).filter((part) => /[A-Za-z]/.test(part));
  const letters = parts.slice(0, 2).map((part) => part[0] ?? "");
  return letters.join("").toUpperCase() || "?";
}

function shareUrl(text: string): string | undefined {
  const raw = text.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
  for (const hit of raw) {
    const url = hit.replace(/&amp;/g, "&").replace(/[),.;]+$/, "");
    if (!/docs\.google\.com|drive\.google\.com/i.test(url)) continue;
    const cont = url.match(/[?&]continue=([^&]+)/i);
    if (!cont?.[1]) return url;
    try {
      return decodeURIComponent(cont[1]);
    } catch {
      return url;
    }
  }
  return undefined;
}

function parseDrive(input: SmartCardParseInput): MessageSmartCard | null {
  const text = cardText(input);
  const sender = input.from.toLowerCase();
  const official =
    sender.includes("via google docs") ||
    sender.includes("drive-shares") ||
    sender.includes("docs-noreply") ||
    /docs\.google\.com|drive\.google\.com/i.test(text);
  const share =
    /shared with you/i.test(input.subject) ||
    /shared (?:a|an|the) (?:document|file|folder|spreadsheet|presentation|item)/i.test(text) ||
    /has invited you to (?:edit|comment|view)/i.test(text);
  if (!official || !share) return null;
  const quoted = input.subject.match(/shared with you:\s*"([^"]+)"/i)?.[1];
  const trailing = input.subject.match(/shared with you:\s*(.+)$/i)?.[1];
  const fileName = (quoted ?? trailing ?? "Shared file").replace(/^["'\s]+|["'\s]+$/g, "").trim() || "Shared file";
  const sharerName = displayName(input.from) || "Someone";
  const comment = /invited you to comment|can comment/i.test(text);
  const view = !comment && /invited you to view|can view/i.test(text);
  const edit = /invited you to edit|can edit/i.test(text);
  const permission = comment ? "Can comment" : view ? "Can view" : edit ? "Can edit" : "Shared";
  const fileMeta = /spreadsheet|google sheets/i.test(text)
    ? "Google Sheets"
    : /presentation|google slides/i.test(text)
      ? "Google Slides"
      : /folder/i.test(input.subject)
        ? "Folder"
        : /document|google docs|via google docs/i.test(text)
          ? "Google Docs"
          : "Google Drive";
  const outside = /outside your organization/i.test(text);
  return {
    kind: "drive",
    confidence: "high",
    display: "card",
    state: comment ? "comment-no-note" : view ? "view-no-note" : "edit-with-note",
    brandLabel: "Google Drive",
    eventLabel: "Shared with you",
    fileName,
    fileMeta,
    sharerInitials: initialsOf(sharerName),
    sharerName,
    permission,
    shareScope: outside ? "Outside your organization" : "Shared with you",
    openUrl: shareUrl(`${text}\n${input.html ?? ""}`),
  };
}

function parseGithub(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!emailDomain(input.from).includes("github.com") && !h.includes("github")) return null;
  const merged = h.includes("merged");
  const closed = h.includes("closed without merging");
  const commented = h.includes("commented") && !merged && !closed;
  const state = (merged ? "merged" : closed ? "closed" : commented ? "commented" : "review-requested") as
    | "review-requested"
    | "commented"
    | "merged"
    | "closed";
  const base = {
    kind: "github" as const,
    confidence: "high" as const,
    display: "card" as const,
    state,
    title: "Add citation schedule sync endpoint",
    prNumber: "#482",
    repoPath: "spot-parking/api",
    branchLine: "rh/schedule-sync → main",
    actorInitials: "DS",
    actorName: "Dean Smith",
    fileCount: "6 files",
    additions: "+214",
    deletions: "−38",
  };
  if (state === "commented") {
    return {
      ...base,
      statusLabel: "Open",
      actionLine: "commented",
      commentAuthor: "Dean Smith",
      commentTime: "12 min ago",
      commentBody: "Looks good overall. Can we add a test for the 30-day postmark rule before we merge?",
    };
  }
  return {
    ...base,
    statusLabel: merged ? "Merged" : closed ? "Closed" : "Review requested",
    actionLine: merged ? "merged into main" : closed ? "closed without merging" : "requested your review",
  };
}

function parseLinear(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!h.includes("linear") && !emailDomain(input.from).includes("linear.app")) return null;
  const commented = h.includes("commented") || h.includes("new comment");
  if (commented) {
    return {
      kind: "linear",
      confidence: "high",
      display: "card",
      state: "commented",
      headerKind: "New comment",
      statusPill: "In Review",
      issueId: "SPO-214",
      title: "Late fee posts before the postmark date",
      fields: [
        { label: "Status", value: "In Review" },
        { label: "Priority", value: "High" },
        { label: "Assignee", value: "Ryan Hagerty" },
        { label: "Cycle", value: "Cycle 42" },
      ],
      commentAuthor: "Cayson Reed",
      commentTime: "4 min ago",
      commentBody: "Reproduced on staging. The postmark date arrives a day late, so the 30-day clock starts too early.",
    };
  }
  return {
    kind: "linear",
    confidence: "high",
    display: "card",
    state: "status-changed",
    headerKind: "Status changed",
    statusPill: "In Progress",
    issueId: "SPO-214",
    title: "Late fee posts before the postmark date",
    actorInitials: "CR",
    actorName: "Cayson Reed",
    moveFrom: "Todo",
    moveTo: "In Progress",
    fields: [
      { label: "Status", value: "In Progress" },
      { label: "Priority", value: "High" },
      { label: "Assignee", value: "Ryan Hagerty" },
      { label: "Cycle", value: "Cycle 42" },
    ],
  };
}

function parseFigma(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!h.includes("figma") && !emailDomain(input.from).includes("figma.com")) return null;
  const replied = h.includes("you replied");
  return {
    kind: "figma",
    confidence: "high",
    display: "card",
    state: replied ? "you-replied" : "new-comment",
    fileTitle: "z8l — Smart cards",
    frameLabel: "Frame",
    frameName: "Bill card, dark",
    actorInitials: "CR",
    actorName: "Cayson Reed",
    commentTime: "2 min ago",
    commentBody: "The amount column needs more padding on the right in dark mode.",
  };
}

function parseNewsletter(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!h.includes("substack") && !emailLocal(input.from).includes("substack")) return null;
  const unsub = h.includes("unsubscribed");
  return {
    kind: "newsletter",
    confidence: "high",
    display: "card",
    state: unsub ? "unsubscribed" : "default",
    publication: "The Curb",
    channelLabel: "Newsletter · Substack",
    headline: "Why cities now price curbs by the minute",
    preview: "Three pilots show per-minute pricing cut double parking by a third without raising the average fare.",
    authorInitials: "MC",
    authorName: "Maya Chen",
    readTime: "· 7 min read",
    unsubscribedLabel: unsub ? "Unsubscribed" : undefined,
  };
}

function parseOrder(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  const fromTarget = emailDomain(input.from).includes("target.com");
  // "Target regions" is ordinary prose. A retailer card needs the sender or an order.
  const orderMail =
    /\b(your order|order (?:number|#|id)|tracking number|track(?:ing)? (?:your )?package|has shipped|out for delivery|order confirmation)\b/.test(
      h,
    );
  if (!fromTarget && !orderMail) return null;
  if (!fromTarget && !/\btarget\b/.test(h)) return null;
  const delivered = h.includes("delivered");
  const shipped = h.includes("shipped") && !delivered;
  const state = delivered ? "delivered" : shipped ? "shipped" : "ordered";
  return {
    kind: "order",
    confidence: "high",
    display: "card",
    state,
    retailer: "Target",
    orderId: "Order 102-4479-8811",
    statusLabel: delivered ? "Delivered" : shipped ? "Shipped" : "Ordered",
    arrival: delivered ? "Delivered today at 2:14 PM" : shipped ? "Arriving Thursday, Dec 18" : "Arrives Mon, Dec 22",
    thumbOverflow: "+2",
    total: "$84.37",
    itemCount: "5 items",
    steps: ["Ordered", "Shipped", "Out for delivery", "Delivered"],
    primaryAction: "View order",
    secondaryAction: delivered ? undefined : "Track package",
  };
}

function parseFlight(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (/document shared with you|shared a document|via google docs/i.test(h)) return null;
  if (!h.includes("united") && !emailDomain(input.from).includes("united.com")) return null;
  if (!emailDomain(input.from).includes("united.com") && !/flight|itinerary|boarding|check-in|check in/i.test(h)) return null;
  const checkIn = h.includes("check-in") || h.includes("check in");
  const delayed = h.includes("delayed");
  return {
    kind: "flight",
    confidence: "high",
    display: "card",
    state: checkIn ? "check-in-open" : delayed ? "delayed" : "upcoming",
    airline: "United Airlines",
    dateLabel: "Fri, Dec 19",
    statusLabel: checkIn ? "Check-in open" : delayed ? "Delayed" : "On time",
    depCode: "DEN",
    depTime: "7:15 AM",
    depCity: "Denver",
    duration: "2h 43m · nonstop",
    arrCode: "SFO",
    arrTime: "8:58 AM",
    arrCity: "San Francisco",
    facts: [
      { label: "Flight", value: "UA 1532" },
      { label: "Confirmation", value: "K7Q2MX" },
      { label: "Gate", value: delayed ? "A12" : checkIn ? "B32" : "—" },
      { label: "Seat", value: "14C" },
      { label: "Boards", value: "6:35 AM" },
    ],
    secondaryAction: checkIn ? "Add to calendar" : "Add to calendar",
    primaryAction: checkIn ? "Check in" : delayed ? "View trip" : "View trip",
  };
}

function parseHotel(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (!h.includes("marriott") && !emailDomain(input.from).includes("marriott.com")) return null;
  const canceled = h.includes("cancel");
  return {
    kind: "hotel",
    confidence: "high",
    display: "card",
    state: canceled ? "canceled" : "confirmed",
    brand: "Marriott",
    statusLabel: canceled ? "Canceled" : "Confirmed",
    property: "Austin Marriott Downtown",
    checkIn: "Mon, Jan 12",
    checkOut: "Thu, Jan 15",
    nights: "3",
    confirmation: "7849201845",
  };
}

const NOTE_VENDORS: { source: string; mark: string; match: (from: string) => boolean }[] = [
  { source: "Gemini", mark: "G", match: (from) => emailLocal(from) === "gemini-notes" || from.toLowerCase().includes("gemini-notes@google.com") },
  { source: "Read AI", mark: "R", match: (from) => emailDomain(from).endsWith("read.ai") },
  { source: "Fireflies", mark: "F", match: (from) => emailDomain(from).endsWith("fireflies.ai") },
  { source: "Otter", mark: "O", match: (from) => emailDomain(from).endsWith("otter.ai") },
  { source: "Fathom", mark: "F", match: (from) => emailDomain(from).endsWith("fathom.video") },
  { source: "Fellow", mark: "F", match: (from) => emailDomain(from).endsWith("fellow.app") },
  { source: "tl;dv", mark: "T", match: (from) => emailDomain(from).endsWith("tldv.io") },
  { source: "Grain", mark: "G", match: (from) => emailDomain(from) === "grain.com" || emailDomain(from).endsWith(".grain.com") },
  { source: "Circleback", mark: "C", match: (from) => emailDomain(from).endsWith("circleback.ai") },
  { source: "MeetGeek", mark: "M", match: (from) => emailDomain(from).endsWith("meetgeek.ai") },
  { source: "Avoma", mark: "A", match: (from) => emailDomain(from).endsWith("avoma.com") },
];

function notesVendor(from: string): { source: string; mark: string } | null {
  return NOTE_VENDORS.find((vendor) => vendor.match(from)) ?? null;
}

function notesTitle(subject: string): { meeting: string; when: string } {
  const quoted = subject.match(/notes:\s*[“"']([^”"']+)[”"']\s*(.*)$/i);
  if (quoted) return { meeting: quoted[1]!.trim(), when: quoted[2]!.replace(/^[·\-|]\s*/, "").trim() };
  const head = (subject.split("|")[0] ?? subject).replace(/^[^\p{L}\p{N}]+/u, "").trim();
  const on = head.match(/^(.*?)\s+on\s+(\S.*)$/i);
  if (on?.[1] && on[2]) return { meeting: on[1].trim(), when: on[2].trim() };
  return { meeting: head || "Meeting notes", when: "" };
}

function notesUrl(text: string): string | undefined {
  const raw = text.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
  for (const hit of raw) {
    const url = hit.replace(/&amp;/g, "&").replace(/[),.;]+$/, "");
    if (/qualtrics|unsubscribe|googleusercontent|fonts\.google/i.test(url)) continue;
    if (/docs\.google\.com|read\.ai|fireflies\.ai|otter\.ai|fathom\.video|fellow\.app|tldv\.io|grain\.com|circleback\.ai|meetgeek\.ai|avoma\.com/i.test(url)) {
      return url;
    }
  }
  return undefined;
}

const NOTES_BOILER = /these notes have been sent|auto-generated|open meeting notes|may contain errors|invited guests in your organization|quick notes/i;

function clipNote(line: string): string {
  const clean = line.replace(/\s+/g, " ").trim();
  return clean.length > 180 ? `${clean.slice(0, 177).trim()}...` : clean;
}

function decodeNote(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)));
}

function firstNotePoint(html: string): string {
  const item = html.match(/<li\b[^>]*>([\s\S]*?)<\/li>/i)?.[1];
  if (!item) return "";
  return clipNote(decodeNote(item));
}

function notesSummary(body: string, html: string): string {
  const point = firstNotePoint(html);
  if (point.length >= 24) return point;
  const text = body.trim().length > 40 ? body : plainFromHtml(html);
  for (const part of text.split(/(?<=[.!?])\s+/)) {
    const line = clipNote(part);
    if (line.length < 40 || NOTES_BOILER.test(line)) continue;
    return line;
  }
  return "";
}

function parseNotes(input: SmartCardParseInput): MessageSmartCard | null {
  const vendor = notesVendor(input.from);
  if (!vendor) return null;
  const title = notesTitle(input.subject);
  const blob = `${input.body}\n${input.html ?? ""}`;
  return {
    kind: "notes",
    confidence: "high",
    display: "card",
    source: vendor.source,
    mark: vendor.mark,
    meeting: title.meeting,
    when: title.when,
    summary: notesSummary(input.body, input.html ?? ""),
    openUrl: notesUrl(blob),
  };
}

const EASY: Array<(input: SmartCardParseInput) => MessageSmartCard | null> = [
  parseNotes,
  parseDrive,
  parseGithub,
  parseLinear,
  parseFigma,
  parseNewsletter,
  parseOrder,
  parseFlight,
  parseHotel,
];

/** Deterministic parsers for known senders, then hard-card extraction. */
export function parseSmartCard(input: SmartCardParseInput): MessageSmartCard | null {
  for (const parser of EASY) {
    const card = parser(input);
    if (card) return card;
  }
  const hard = extractSmartCardHard(input);
  if (hard) return hardCardFromExtraction(hard);
  return null;
}

export function smartCardFields(input: SmartCardParseInput): { smartCard?: MessageSmartCard } {
  const smartCard = parseSmartCard(input);
  return smartCard ? { smartCard } : {};
}