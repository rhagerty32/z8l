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
  if (!emailDomain(input.from).endsWith("github.com")) return null;
  const subject = input.subject.replace(/\s+/g, " ").trim();
  const pr = subject.match(/^\[([^\]]+)\]\s+(.+?)\s+\(#(\d+)\)/);
  if (!pr?.[1] || !pr[2] || !pr[3]) return null;
  const text = `${input.body}\n${input.snippet ?? ""}`;
  const merged = /\bmerged\b/i.test(text);
  const closed = /closed without merging|\bclosed\b/i.test(text) && !merged;
  const commented = /\bcommented\b/i.test(text) && !merged && !closed;
  const review = /requested your review/i.test(text);
  const state = (merged ? "merged" : closed ? "closed" : commented ? "commented" : "review-requested") as
    | "review-requested"
    | "commented"
    | "merged"
    | "closed";
  const actorName = displayName(input.from);
  const files = text.match(/(\d+)\s+files?\s+changed/i);
  const additions = text.match(/(?:^|\s)\+(\d+)\b/);
  const deletions = text.match(/[−–-](\d+)\b/);
  const branch = text.match(/([\w./+-]+)\s+(?:into|→|->)\s+([\w./+-]+)/);
  const quoted = text.match(/[“"]([^”"]{8,500})[”"]/)?.[1]?.trim();
  const actionLine =
    text.match(/requested your review|commented(?: on [^.]{0,80})?|merged(?: into [\w./+-]+)?|closed without merging/i)?.[0] ??
    "";
  return {
    kind: "github",
    confidence: "high",
    display: "card",
    state,
    statusLabel: merged ? "Merged" : closed ? "Closed" : review ? "Review requested" : commented ? "Open" : "Open",
    title: pr[2].trim(),
    prNumber: `#${pr[3]}`,
    repoPath: pr[1].trim(),
    branchLine: branch ? `${branch[1]} → ${branch[2]}` : "",
    actorInitials: actorName ? initialsOf(actorName) : "",
    actorName,
    actionLine,
    fileCount: files ? `${files[1]} ${files[1] === "1" ? "file" : "files"}` : "",
    additions: additions ? `+${additions[1]}` : "",
    deletions: deletions ? `−${deletions[1]}` : "",
    commentAuthor: commented ? actorName : undefined,
    commentBody: commented ? quoted : undefined,
  };
}

function niceName(name: string): string {
  return name.replace(/\p{L}[\p{L}'’-]*/gu, (word) =>
    word === word.toLowerCase() ? `${word[0]!.toUpperCase()}${word.slice(1)}` : word,
  );
}

function linearFields(text: string): { label: string; value: string }[] {
  const fields: { label: string; value: string }[] = [];
  for (const label of ["Status", "Priority", "Assignee", "Cycle", "Project", "Team"]) {
    const match = text.match(new RegExp(`\\b${label}\\s*[:\\-]\\s*([^\\n.]{1,40})`, "i"));
    if (!match?.[1]) continue;
    fields.push({ label, value: match[1].trim() });
  }
  return fields;
}

function parseLinear(input: SmartCardParseInput): MessageSmartCard | null {
  if (!emailDomain(input.from).endsWith("linear.app")) return null;
  const subject = input.subject.replace(/\s+/g, " ").trim();
  const idMatch = subject.match(/\[([A-Za-z][A-Za-z0-9]+-\d+)\]/);
  if (!idMatch?.[1] || idMatch.index == null) return null;
  const issueId = idMatch[1].toUpperCase();
  const title = subject
    .slice(idMatch.index + idMatch[0].length)
    .replace(/^[\s:—-]+/, "")
    .trim();
  const before = subject.slice(0, idMatch.index).trim();
  const who =
    before.match(/^(.+?)\s+(?:assigned the issue|changed status|marked|commented|mentioned|requested)\b/i)?.[1] ?? "";
  const commented = /commented on|mentioned you in a comment/i.test(subject);
  const statusTo = subject.match(/changed status to\s+(.+?)\s+for\b/i)?.[1]?.trim();
  const assigned = /assigned the issue to you/i.test(subject);
  const due = /issue due today/i.test(subject);
  const actorName = niceName(who || (/^linear$/i.test(displayName(input.from)) ? "" : displayName(input.from)));
  const headerKind = commented
    ? "New comment"
    : statusTo
      ? "Status changed"
      : assigned
        ? "Assigned to you"
        : due
          ? "Due today"
          : "Issue";
  const statusPill = commented ? "Comment" : statusTo ? statusTo : assigned ? "Assigned" : due ? "Due" : "Issue";
  const commentText = input.body.replace(/\s+/g, " ").trim();
  const commentBody =
    commented && commentText && !/unread notification|open your inbox|unsubscribe/i.test(commentText)
      ? commentText.slice(0, 240)
      : undefined;
  return {
    kind: "linear",
    confidence: "high",
    display: "card",
    state: commented ? "commented" : "status-changed",
    headerKind,
    statusPill,
    issueId,
    title: title || issueId,
    actorInitials: actorName ? initialsOf(actorName) : "",
    actorName: actorName || undefined,
    moveTo: statusTo,
    fields: linearFields(`${input.body}\n${input.snippet ?? ""}`),
    commentAuthor: commented ? actorName : undefined,
    commentBody,
  };
}

function isFigmaNotice(from: string): boolean {
  const domain = emailDomain(from);
  if (domain !== "figma.com" && !domain.endsWith(".figma.com")) return false;
  const local = emailLocal(from);
  if (/^(announce|support|hello|team|news|info|billing)/.test(local)) return false;
  return true;
}

function decodeHref(href: string): string {
  return href.replace(/&amp;/g, "&").replace(/[),.;]+$/, "");
}

function ctaUrl(html: string, label: RegExp): string | undefined {
  const re = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const inner = match[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (label.test(inner)) return decodeHref(match[1]);
  }
  return undefined;
}

function firstFigmaUrl(text: string): string | undefined {
  const raw = text.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
  for (const hit of raw) {
    const url = decodeHref(hit);
    if (/figma\.com\/(?:design|file|proto|board)\//i.test(url) || /click\.figma\.com/i.test(url)) return url;
  }
  return undefined;
}

function figmaPlain(input: SmartCardParseInput): string {
  const fromHtml = input.html ? plainFromHtml(input.html) : "";
  return `${input.subject}\n${input.body}\n${fromHtml}`;
}

function memberLine(text: string): string {
  const flat = text.replace(/\s+/g, " ");
  const tail = flat.match(/\sand\s+(\d+)\s+other members/i);
  if (!tail || tail.index == null) return "";
  const before = flat.slice(0, tail.index);
  const person = "[A-Z][\\p{L}'’]+(?:\\s+[A-Z][\\p{L}'’]+)?";
  const names = before.match(new RegExp(`(${person}(?:,\\s*${person}){1,6})$`, "u"));
  if (!names?.[1]) return "";
  return `${names[1]} and ${tail[1]} other members`;
}

function teamInvite(input: SmartCardParseInput, text: string): MessageSmartCard | null {
  const subject = input.subject.replace(/\s+/g, " ").trim();
  const fromSubject = subject.match(/^(.+?) has invited you to join the team\s+(.+)$/i);
  const fromBody = text
    .replace(/\s+/g, " ")
    .match(/([A-Z][\p{L}'’. -]{0,80}?) has invited you to join the team\s+(.+?)(?=\s+Invited by|\s+Join team|\s+Figma is where|$)/u);
  const actor = (fromSubject?.[1] ?? fromBody?.[1] ?? "").trim();
  const team = (fromSubject?.[2] ?? fromBody?.[2] ?? "").replace(/\s+/g, " ").trim();
  if (!actor || !team) return null;
  const html = input.html ?? "";
  return {
    kind: "figma",
    confidence: "high",
    display: "card",
    state: "team-invite",
    fileTitle: team,
    frameLabel: "",
    frameName: `Invited by ${actor}`,
    actorInitials: initialsOf(actor),
    actorName: actor,
    commentTime: "",
    commentBody: memberLine(text),
    openUrl: ctaUrl(html, /^join team$/i) ?? firstFigmaUrl(`${text}\n${html}`),
    actionLabel: "Join team",
  };
}

function commentFrame(text: string): string {
  for (const line of text.split(/\n/)) {
    const trimmed = line.trim();
    const labeled = trimmed.match(/^(?:frame|page)\s*[:·-]\s*(.+)$/i);
    if (labeled?.[1]) return labeled[1].trim();
  }
  return "";
}

const FIGMA_BOILER =
  /figma is where teams|760 market street|unsubscribe|manage (?:your )?notifications|this email was sent|open in figma|view in figma|reply in figma|view comment/i;

function commentBody(text: string, file: string, actor: string): string {
  const quoted = text.match(/[“"]([^”"]{8,500})[”"]/);
  if (quoted?.[1]) return quoted[1].replace(/\s+/g, " ").trim();
  let flat = text.replace(/\s+/g, " ").trim();
  if (actor) flat = flat.replace(actor, " ");
  if (file) flat = flat.replace(file, " ");
  flat = flat.replace(FIGMA_BOILER, " ");
  const sentence = flat.match(/[A-Z][^.]{12,240}\./);
  return sentence?.[0]?.replace(/\s+/g, " ").trim() ?? "";
}

function figmaComment(input: SmartCardParseInput, text: string): MessageSmartCard | null {
  const subject = input.subject.replace(/\s+/g, " ").trim();
  const mentioned = subject.match(/^(.+?) mentioned you in (.+)$/i);
  const replied = subject.match(/^(.+?) replied to (?:your|a) comment in (.+)$/i);
  const left = subject.match(/^(.+?) left (?:a comment|\d+ comments?) (?:in|on) (.+)$/i);
  const count = subject.match(/^(\d+) new comments? in (.+)$/i);
  let actor = "";
  let file = "";
  let digest = "";
  if (mentioned) {
    actor = mentioned[1]!.trim();
    file = mentioned[2]!.trim();
  } else if (replied) {
    actor = replied[1]!.trim();
    file = replied[2]!.trim();
  } else if (left) {
    actor = left[1]!.trim();
    file = left[2]!.trim();
  } else if (count) {
    digest = `${count[1]} new comments`;
    file = count[2]!.trim();
  } else {
    return null;
  }
  file = file.replace(/^["“]|["”]$/g, "").trim();
  const body = commentBody(text, file, actor) || digest;
  if (!file || !body) return null;
  const frame = commentFrame(input.body);
  const html = input.html ?? "";
  return {
    kind: "figma",
    confidence: "high",
    display: "card",
    state: "new-comment",
    fileTitle: file,
    frameLabel: frame ? "Frame" : "",
    frameName: frame,
    actorInitials: actor ? initialsOf(actor) : "",
    actorName: actor,
    commentTime: "",
    commentBody: body,
    openUrl:
      ctaUrl(html, /open in figma|view in figma|reply in figma|view comment/i) ??
      firstFigmaUrl(`${text}\n${html}`),
    actionLabel: "Open in Figma",
  };
}

function parseFigma(input: SmartCardParseInput): MessageSmartCard | null {
  if (!isFigmaNotice(input.from)) return null;
  const text = figmaPlain(input);
  return teamInvite(input, text) ?? figmaComment(input, text);
}

function firstPreview(body: string): string {
  const text = body.replace(/\s+/g, " ").trim();
  if (!text || /^(unsubscribe|view this post|you are receiving)/i.test(text)) return "";
  const sentence = text.split(/(?<=[.!?])\s+/)[0] ?? text;
  const line = sentence.length < 40 ? text : sentence;
  return line.length > 180 ? `${line.slice(0, 177).trim()}...` : line;
}

function parseNewsletter(input: SmartCardParseInput): MessageSmartCard | null {
  if (!emailDomain(input.from).endsWith("substack.com")) return null;
  const headline = input.subject.replace(/\s+/g, " ").trim();
  if (!headline) return null;
  const name = displayName(input.from);
  const fromPub = name.match(/^(.+?)\s+from\s+(.+)$/i);
  const publication = (fromPub?.[2] ?? name) || "Substack";
  const authorName = fromPub?.[1]?.trim() ?? "";
  const read = `${input.subject}\n${input.body}`.match(/\b(\d+)\s+min read\b/i);
  const unsub = /unsubscribed/i.test(`${input.subject}\n${input.body}`);
  return {
    kind: "newsletter",
    confidence: "high",
    display: "card",
    state: unsub ? "unsubscribed" : "default",
    publication,
    channelLabel: "Substack",
    headline,
    preview: firstPreview(input.body),
    authorInitials: authorName ? initialsOf(authorName) : "",
    authorName,
    readTime: read ? `· ${read[1]} min read` : "",
    unsubscribedLabel: unsub ? "Unsubscribed" : undefined,
  };
}

function parseOrder(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  const domain = emailDomain(input.from);
  const fromTarget = domain === "target.com" || domain.endsWith(".target.com");
  // "Target regions" is ordinary prose. A retailer card needs the sender or an order.
  const orderMail =
    /\b(your order|order (?:number|#|id)|tracking number|track(?:ing)? (?:your )?package|has shipped|out for delivery|order confirmation)\b/.test(
      h,
    );
  if (!fromTarget && !orderMail) return null;
  if (!fromTarget && !/\btarget\b/.test(h)) return null;
  if (!orderMail) return null;
  const text = `${input.subject}\n${input.body}`;
  const orderNum = text.match(/\border\s*(?:number|#|id)\s*[:#]?\s*([A-Z0-9-]{4,})/i)?.[1];
  const tracking = text.match(/\btracking number\s+([A-Z0-9-]{4,})/i)?.[1];
  const total = text.match(/\$\d[\d,]*(?:\.\d{2})?/)?.[0] ?? "";
  const orderId = orderNum ? `Order ${orderNum}` : tracking ? `Tracking ${tracking}` : "";
  if (!orderId && !total) return null;
  const delivered = /\bdelivered\b/i.test(h);
  const shipped = /\b(shipped|out for delivery)\b/i.test(h) && !delivered;
  const items = text.match(/\b(\d+)\s+items?\b/i);
  const arrival = text.match(/\b((?:out for delivery|arriving|delivered|arrives)\b[^.]{0,48})/i)?.[1]?.replace(/\s+/g, " ").trim() ?? "";
  const state = delivered ? "delivered" : shipped ? "shipped" : "ordered";
  return {
    kind: "order",
    confidence: "high",
    display: "card",
    state,
    retailer: displayName(input.from) || "Target",
    orderId,
    statusLabel: delivered ? "Delivered" : shipped ? "Shipped" : "Ordered",
    arrival,
    total,
    itemCount: items ? `${items[1]} ${items[1] === "1" ? "item" : "items"}` : "",
    steps: ["Ordered", "Shipped", "Out for delivery", "Delivered"],
    primaryAction: "View order",
    secondaryAction: tracking && !delivered ? "Track package" : undefined,
  };
}

function parseFlight(input: SmartCardParseInput): MessageSmartCard | null {
  const h = hay(input);
  if (/document shared with you|shared a document|via google docs/i.test(h)) return null;
  const official = emailDomain(input.from).endsWith("united.com");
  if (!official && !/\bunited\b/i.test(`${input.from}\n${input.subject}`)) return null;
  const text = `${input.subject}\n${input.body}`;
  const flight = text.match(/\b([A-Z]{2})\s?(\d{2,4})\b/);
  if (!flight || !/flight|itinerary|boarding|check-?in/i.test(h)) return null;
  const route = text.match(/\b([A-Z]{3})\b\s*(?:to|→|–|-)\s*\b([A-Z]{3})\b/);
  const depTime = text.match(/\bdep(?:art(?:s|ure)?)?\s*[:\s]\s*(\d{1,2}:\d{2}\s*(?:AM|PM)?)/i)?.[1] ?? "";
  const arrTime = text.match(/\barr(?:iv(?:e|al|es))?\s*[:\s]\s*(\d{1,2}:\d{2}\s*(?:AM|PM)?)/i)?.[1] ?? "";
  const dateLabel = text.match(/\b([A-Z][a-z]{2},?\s+[A-Z][a-z]{2,8}\s+\d{1,2})\b/)?.[1] ?? "";
  const duration = text.match(/\b(\d+h(?:\s*\d+m)?(?:\s*·\s*nonstop)?)\b/i)?.[1] ?? "";
  const confirmation = text.match(/\bconfirmation\s*[:#]?\s*([A-Z0-9]{5,})\b/i)?.[1];
  const gate = text.match(/\bgate\s*[:#]?\s*([A-Z]?\d{1,3}[A-Z]?)\b/i)?.[1];
  const seat = text.match(/\bseat\s*[:#]?\s*(\d{1,3}[A-Z])\b/i)?.[1];
  const checkIn = /check-?in open|check in now/i.test(h);
  const delayed = /\bdelayed\b/i.test(h);
  const facts: { label: string; value: string }[] = [{ label: "Flight", value: `${flight[1]}${flight[2]}` }];
  if (confirmation) facts.push({ label: "Confirmation", value: confirmation });
  if (gate) facts.push({ label: "Gate", value: gate });
  if (seat) facts.push({ label: "Seat", value: seat });
  return {
    kind: "flight",
    confidence: "high",
    display: "card",
    state: checkIn ? "check-in-open" : delayed ? "delayed" : "upcoming",
    airline: official ? "United Airlines" : displayName(input.from) || "United Airlines",
    dateLabel,
    statusLabel: checkIn ? "Check-in open" : delayed ? "Delayed" : "Flight",
    depCode: route?.[1] ?? "",
    depTime,
    depCity: "",
    duration,
    arrCode: route?.[2] ?? "",
    arrTime,
    arrCity: "",
    facts,
    primaryAction: checkIn ? "Check in" : "View trip",
  };
}

function parseHotel(input: SmartCardParseInput): MessageSmartCard | null {
  const domain = emailDomain(input.from);
  if (!domain.endsWith("marriott.com") && !/\bmarriott\b/i.test(input.from)) return null;
  const text = `${input.subject}\n${input.body}`;
  const confirmation = text.match(/\bconfirmation(?:\s+(?:number|#|code))?\s*[:#]?\s*([A-Z0-9-]{5,})\b/i)?.[1] ?? "";
  const checkIn = text.match(/\bcheck[- ]?in\s*[:\s]\s*([A-Z][a-z]{2},?\s+[A-Z][a-z]{2,8}\s+\d{1,2})\b/i)?.[1] ?? "";
  const checkOut = text.match(/\bcheck[- ]?out\s*[:\s]\s*([A-Z][a-z]{2},?\s+[A-Z][a-z]{2,8}\s+\d{1,2})\b/i)?.[1] ?? "";
  if (!confirmation && !checkIn) return null;
  const nights = text.match(/\b(\d+)\s+nights?\b/i)?.[1] ?? "";
  const canceled = /\bcancel(?:led|ed|lation)?\b/i.test(text);
  const property = displayName(input.from) || input.subject.replace(/\s+/g, " ").trim();
  return {
    kind: "hotel",
    confidence: "high",
    display: "card",
    state: canceled ? "canceled" : "confirmed",
    brand: "Marriott",
    statusLabel: canceled ? "Canceled" : "Confirmed",
    property,
    checkIn,
    checkOut,
    nights,
    confirmation,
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