/**
 * A support-desk thread (Zendesk first, close cousins when the markers are
 * unmistakable) read back into the header card + timeline the thread shows.
 * Pure text parsing: no DOM, so it unit-tests in node and runs in the renderer.
 */

export type SupportStatus = "solved" | "closed" | "open" | "pending" | "on-hold";

export type SupportEntry = {
  author: string;
  role: "you" | "agent" | "system";
  /** ISO instant when the entry time could be pinned down. */
  at?: string;
  body: string;
};

export type SupportSurveyOption = { label: string; href: string; score?: number };

export type SupportTicket = {
  provider: string;
  company: string;
  ticketId?: string;
  status: SupportStatus;
  statusLabel: string;
  agent?: string;
  escalated: boolean;
  openedAt?: string;
  lastReplyAt: string;
  tags: string[];
  entries: SupportEntry[];
  survey?: { question: string; options: SupportSurveyOption[] };
  /** Earlier thread messages folded into the timeline. */
  foldedCount: number;
  hiddenIds: string[];
};

export type SupportMessage = {
  id: string;
  from: string;
  fromName?: string;
  replyTo?: string[];
  sentAt: string;
  body: string;
  quotedBody?: string;
  htmlBody?: string;
  rawHtmlBody?: string;
  fromSelf?: boolean;
  isDraft?: boolean;
  scheduledAt?: string;
};

const PROVIDER_DOMAINS: [RegExp, string][] = [
  [/(^|\.)zendesk\.com$/, "Zendesk"],
  [/(^|\.)freshdesk\.com$/, "Freshdesk"],
  [/(^|\.)intercom-mail\.com$/, "Intercom"],
  [/(^|\.)helpscout\.net$/, "Help Scout"],
  [/(^|\.)helpdesk\.com$/, "Helpdesk"],
];

const REPLY_MARKER =
  /##\s*In replies all text above this line is added to the ticket\s*##|##-\s*Please type your reply above this line\s*-##|-{2,}\s*Type your reply above this line\s*-{2,}/i;

const TICKET_SUBJECT =
  /\b(?:request|ticket|case|incident)\s*#\s*(\d{3,})\b|\[#(\d{3,})\]/i;

function clean(value: string): string {
  return value
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function domainOf(email: string): string {
  return email.toLowerCase().split("@")[1]?.replace(/[>\s]+$/g, "") ?? "";
}

function titleCase(value: string): string {
  return value
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

const SUPPORT_SUFFIX = /\s+(support|help desk|helpdesk|customer care|customer support|care team|support team)$/i;

/** "Ruben Castilla (Twilio Support)" -> agent Ruben Castilla, company Twilio. */
function agentFromName(message: SupportMessage): string | undefined {
  const name = clean(message.fromName ?? "");
  const person = name.match(/^(.+?)\s*\([^)]+\)\s*$/)?.[1]?.trim();
  if (!person || SUPPORT_SUFFIX.test(person) || /^support$/i.test(person)) return undefined;
  return person;
}

function companyFrom(message: SupportMessage, provider: string): string {
  const name = clean(message.fromName ?? "");
  const paren = name.match(/\(([^)]+)\)\s*$/)?.[1]?.replace(/^via\s+/i, "").trim();
  if (paren) {
    const inner = paren.replace(SUPPORT_SUFFIX, "").trim();
    if (inner && !/^support$/i.test(inner)) return inner;
  }
  const bare = name.replace(/\s*\([^)]*\)\s*$/, "");
  const stripped = bare.replace(SUPPORT_SUFFIX, "");
  if (stripped && stripped !== bare) return stripped;
  const sub = domainOf(message.from).split(".")[0] ?? "";
  if (sub && !["support", "help", "mail", "email", "notifications", "noreply", "no-reply"].includes(sub)) {
    return titleCase(sub);
  }
  if (bare && !/^support$/i.test(bare)) return bare;
  return provider === "Support" ? "Support" : `${provider} support`;
}

type Detection = { provider: string; ticketId?: string };

function detect(message: SupportMessage, subject: string): Detection | null {
  if (message.fromSelf || message.isDraft) return null;
  const hosts = [message.from, ...(message.replyTo ?? [])].map(domainOf);
  const provider = PROVIDER_DOMAINS.find(([pattern]) => hosts.some((host) => pattern.test(host)))?.[1];
  const subjectMatch = subject.match(TICKET_SUBJECT);
  const ticketId = subjectMatch?.[1] ?? subjectMatch?.[2];
  const marker = REPLY_MARKER.test(message.body);
  if (provider) return { provider, ticketId };
  // A custom-domain desk: the reply marker, a ticket subject, and a support
  // mailbox together — any one alone is too easy to quote or forward.
  const local = message.from.toLowerCase().split("@")[0] ?? "";
  if (ticketId && marker && /support|help|care|ticket/.test(local)) return { provider: "Support", ticketId };
  return null;
}

const BOILERPLATE_LINE =
  /^(this email is a service from|you received this (message|email) because|powered by (zendesk|freshdesk|intercom|help scout)|unsubscribe|view (this )?ticket|ticket #\d+|request #\d+|this is an automated|please do not reply|do not reply to this|sent from my|get outlook)/i;

const SURVEY_LINE =
  /^(very satisfied|satisfied|neither satisfied nor dissatisfied|dissatisfied|very dissatisfied|good|bad)(\s+\1)?$/i;

/** The new agent text in a support email: marker, survey block, recap, and footer folded away. */
function agentText(body: string): string {
  let text = clean(body.replace(REPLY_MARKER, ""));
  const recapAt = text.search(/here'?s a reminder of what your ticket was about:?/i);
  if (recapAt >= 0) text = text.slice(0, recapAt);
  const lines = text.split("\n").filter((line) => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    if (BOILERPLATE_LINE.test(trimmed)) return false;
    if (SURVEY_LINE.test(trimmed)) return false;
    return true;
  });
  text = clean(lines.join("\n"));
  // Survey-only mail: the ask itself is the survey strip, not a timeline entry.
  if (/how would you rate|answer our survey|take a moment to answer|how satisfied were you/i.test(text)) {
    const kept = text
      .split(/\n{2,}/)
      .filter((para) => !/survey|how satisfied|how would you rate|love to hear what you think/i.test(para))
      .filter((para) => !/^hello\b[^,]*,?$/i.test(para.trim()) && !/^hi\b[^,]*,?$/i.test(para.trim()));
    text = clean(kept.join("\n\n"));
  }
  // Drop a bare greeting left on its own.
  text = clean(text.replace(/^(hello|hi|dear)\b[^\n]{0,60},\s*\n+/i, ""));
  return text;
}

const TZ_OFFSETS: Record<string, number> = {
  UTC: 0, GMT: 0, EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7,
  AKST: -9, AKDT: -8, HST: -10,
};

/** "Dec 24, 2026, 12:10 PM PST" (Zendesk recap stamp) -> ISO instant. */
function recapDate(label: string): string | undefined {
  const match = label.match(
    /^([A-Z][a-z]{2})\.?\s+(\d{1,2}),\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*(AM|PM)?\s*([A-Z]{2,5})?/i,
  );
  if (!match) return undefined;
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const month = months.indexOf(match[1]!.toLowerCase());
  if (month < 0) return undefined;
  let hour = Number(match[4]);
  const meridiem = match[6]?.toUpperCase();
  if (meridiem === "PM" && hour < 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;
  const offset = TZ_OFFSETS[match[7]?.toUpperCase() ?? ""] ?? 0;
  const utc = Date.UTC(Number(match[3]), month, Number(match[2]), hour - offset, Number(match[5]));
  return new Date(utc).toISOString();
}

const RECAP_HEAD =
  /^[ \t]*([^\n]{2,80}?)[ \t]*\n[ \t]*((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},\s+\d{4},?\s+\d{1,2}:\d{2}\s*(?:AM|PM)?\s*[A-Z]{0,5})[ \t]*$/gim;

/** History blocks Zendesk folds into the recap / quoted body. */
function recapEntries(text: string, company: string, selfEmails: Set<string>): SupportEntry[] {
  const heads = [...text.matchAll(RECAP_HEAD)];
  const entries: SupportEntry[] = [];
  heads.forEach((head, index) => {
    const start = (head.index ?? 0) + head[0].length;
    const end = index + 1 < heads.length ? heads[index + 1]!.index : text.length;
    const rawAuthor = clean(head[1] ?? "");
    const body = clean(text.slice(start, end).replace(REPLY_MARKER, ""));
    if (!rawAuthor || !body) return;
    const emailAuthor = rawAuthor.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0]?.toLowerCase();
    const isYou = emailAuthor ? selfEmails.has(emailAuthor) : false;
    const author = isYou
      ? "You"
      : rawAuthor.replace(/\s*\([^)]*\)\s*$/, "").trim() || company;
    entries.push({
      author,
      role: isYou ? "you" : "agent",
      at: recapDate(head[2] ?? ""),
      body: stripSignoff(body),
    });
  });
  return entries;
}

/** A trailing "Best, Ryan Hagerty / Spot Parking" block is chrome, not content. */
function stripSignoff(body: string): string {
  return clean(
    body.replace(
      /\n{1,2}(best|best regards|kind regards|regards|thanks|thank you|sincerely|cheers),?\s*\n[^\n]{1,60}(\n[^\n]{1,60})?\s*$/i,
      "",
    ),
  );
}

function signoffName(body: string): string | undefined {
  const match = body.match(
    /(?:best regards|kind regards|regards|sincerely|cheers|thank you|thanks),?\s*\n\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\s*(?:\n|$)/,
  );
  return match?.[1];
}

function statusFrom(subject: string, latestText: string, survey: boolean): SupportStatus {
  const text = `${subject}\n${latestText}`;
  if (survey && /how would you rate|rate the support|satisfaction survey/i.test(subject)) return "solved";
  if (/\b(ticket|case|request)\b[^.\n]{0,40}\b(has been|is now|was)\s+(closed)\b|\bmarked as closed\b/i.test(text)) return "closed";
  if (
    /\b(marked|marking)\b[^.\n]{0,40}\bas solved\b|\bgo ahead and mark\b[^.\n]{0,40}\bsolved\b|\b(ticket|case|request)\b[^.\n]{0,40}\b(has been|is now|was)\s+(solved|resolved)\b|\bstatus:\s*(solved|resolved)\b/i.test(text)
  ) {
    return "solved";
  }
  if (/\bon hold\b|\bplaced\b[^.\n]{0,30}\bhold\b|\bstatus:\s*on[- ]hold\b/i.test(text)) return "on-hold";
  if (/\bmarking\b[^.\n]{0,40}\bas pending\b|\bawaiting your (response|reply)\b|\bstatus:\s*pending\b/i.test(text)) return "pending";
  return "open";
}

const SURVEY_LABEL = /very satisfied|satisfied|dissatisfied|neither|good|bad|thumbs/i;

function surveyFrom(message: SupportMessage): SupportTicket["survey"] {
  const html = `${message.htmlBody ?? ""}\n${message.rawHtmlBody ?? ""}`;
  if (!html.trim()) return undefined;
  const options: SupportSurveyOption[] = [];
  for (const anchor of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = (anchor[1] ?? "").replace(/&amp;/g, "&");
    if (!/^https?:\/\//i.test(href)) continue;
    const label = clean((anchor[2] ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
    const scoreMatch = href.match(/[?&](?:overall_csat|csat|score|rating|satisfaction)=(\d{1,2})\b/i);
    const wordScore = href.match(/satisfaction\/(good|bad)\b/i)?.[1]?.toLowerCase();
    const isSurvey = Boolean(scoreMatch || wordScore) || (/survey|satisfaction|csat/i.test(href) && SURVEY_LABEL.test(label));
    if (!isSurvey) continue;
    const score = scoreMatch ? Number(scoreMatch[1]) : wordScore === "good" ? 2 : wordScore === "bad" ? 1 : undefined;
    const shown = SURVEY_LABEL.test(label) && label.length <= 40 ? label : scoreLabel(score);
    if (!shown) continue;
    if (options.some((option) => option.href === href || (score != null && option.score === score))) continue;
    options.push({ label: shown, href, score });
  }
  if (options.length < 2) return undefined;
  options.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const question =
    message.body
      .split("\n")
      .map((line) => line.trim())
      .find((line) => /\?$/.test(line) && /satisfied|rate|support/i.test(line) && line.length <= 120) ??
    "How satisfied were you with support?";
  return { question, options: options.slice(0, 5) };
}

function scoreLabel(score?: number): string {
  return ["", "Very Dissatisfied", "Dissatisfied", "Neither Satisfied nor Dissatisfied", "Satisfied", "Very Satisfied"][score ?? 0] ?? "";
}

/**
 * The ticket view for one bubble: the representative (latest support message)
 * carries the card; earlier ticket messages fold into its timeline.
 */
export function supportTicketInThread(
  message: SupportMessage,
  threadMessages: SupportMessage[],
  subject: string,
  selfEmails: string[],
): { ticket: SupportTicket | null; hide: boolean } {
  const self = new Set(selfEmails.map((email) => email.toLowerCase()));
  const isOwn = (item: SupportMessage) => Boolean(item.fromSelf) || self.has(item.from.toLowerCase());
  const support = threadMessages
    .map((item) => ({ item, found: detect(item, subject) }))
    .filter((entry): entry is { item: SupportMessage; found: Detection } => Boolean(entry.found));
  if (support.length === 0) return { ticket: null, hide: false };
  const representative = support[support.length - 1]!;
  const repIndex = threadMessages.findIndex((item) => item.id === representative.item.id);
  const folded = threadMessages.filter(
    (item, index) =>
      index < repIndex &&
      !item.isDraft &&
      !item.scheduledAt &&
      (detect(item, subject) || isOwn(item)),
  );
  if (message.id !== representative.item.id) {
    return { ticket: null, hide: folded.some((item) => item.id === message.id) };
  }

  const { provider, ticketId } = representative.found;
  const company = companyFrom(representative.item, provider);
  const survey = surveyFrom(representative.item);

  const entries: SupportEntry[] = [];
  const seen = new Set<string>();
  const add = (entry: SupportEntry) => {
    const full = clean(entry.body);
    const body = full.length > 3000 ? `${full.slice(0, 3000).trimEnd()}…` : full;
    if (!body) return;
    const key = `${entry.role}|${body.slice(0, 80).toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ ...entry, body });
  };

  for (const item of [...folded, representative.item]) {
    if (isOwn(item)) {
      add({ author: "You", role: "you", at: item.sentAt, body: stripSignoff(clean(item.body)) });
      continue;
    }
    // Recap history first: it carries the real authors and times.
    for (const entry of recapEntries(`${item.body}\n${item.quotedBody ?? ""}`, company, self)) add(entry);
    const text = agentText(item.body);
    if (text) {
      add({
        author: agentFromName(item) ?? signoffName(item.body) ?? company,
        role: "agent",
        at: item.sentAt,
        body: stripSignoff(text),
      });
    }
  }
  entries.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));

  const latestAgent = [...entries].reverse().find((entry) => entry.role === "agent");
  const status = statusFrom(subject, `${representative.item.body}\n${latestAgent?.body ?? ""}`, Boolean(survey));
  if (entries.length === 0 && !survey) return { ticket: null, hide: false };
  if (status === "solved" || status === "closed" || status === "on-hold") {
    entries.push({
      author: "",
      role: "system",
      at: representative.item.sentAt,
      body: status === "on-hold" ? "On hold" : status === "closed" ? "Ticket closed" : "Ticket solved",
    });
  }

  const lastEntry = [...entries].reverse().find((entry) => entry.role !== "system");
  const statusLabel =
    status === "solved"
      ? "Solved"
      : status === "closed"
        ? "Closed"
        : status === "on-hold"
          ? "On hold"
          : status === "pending"
            ? "Pending · waiting on you"
            : lastEntry?.role === "you"
              ? "Open · waiting on support"
              : "Open";
  const errorTag = `${subject}\n${representative.item.body}`.match(/\berror\s+(\d{4,5})\b/i);
  const agent =
    latestAgent && latestAgent.author !== company && latestAgent.author !== `${company} Support`
      ? latestAgent.author
      : (agentFromName(representative.item) ?? signoffName(representative.item.body));

  return {
    hide: false,
    ticket: {
      provider,
      company,
      ticketId: ticketId ?? representative.item.body.match(/\bticket\s*#(\d{3,})\b/i)?.[1],
      status,
      statusLabel,
      agent,
      escalated: /\bescalat/i.test(representative.item.body),
      openedAt: entries.find((entry) => entry.at)?.at,
      lastReplyAt: representative.item.sentAt,
      tags: errorTag ? [`Error ${errorTag[1]}`] : [],
      entries: entries.slice(-14),
      survey,
      foldedCount: folded.length,
      hiddenIds: folded.map((item) => item.id),
    },
  };
}
