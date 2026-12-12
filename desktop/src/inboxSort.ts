import {
  looksLikeHumanConversation,
  looksLikeHumanMailbox,
  looksTransactional,
  marketingHitCount,
  stripQuotedHistory,
} from "./emailLayout";
import { extractFromText, looksLikeFilingSlip, messageExtractText } from "./emailExtract";
import { looksAutomatedEmail } from "./waiting";
import { faceMessages } from "./conversationFace";
import type { Conversation, GmailLabel, InboxSortMode, InboxTab, Message, Nav, Z8lBucket } from "./types";

export { defaultInboxNav, sameNav, toggleFilterNav } from "./inboxNav";

export const INBOX_SORT_MODES: { id: InboxSortMode; title: string; detail: string }[] = [
  { id: "z8l", title: "z8l", detail: "One Inbox." },
  { id: "gmail", title: "Gmail tabs (legacy)", detail: "Primary, Social, Promotions, Updates, and Forums." },
];

export const Z8L_BUCKETS: { id: Z8lBucket; label: string; detail: string }[] = [
  { id: "imbox", label: "Inbox", detail: "People and real conversations." },
  { id: "feed", label: "Feed", detail: "Newsletters and social, as a scroll." },
  { id: "paperTrail", label: "Paper Trail", detail: "Receipts, codes, tickets, shipping." },
];

const PRODUCT_NEWS =
  /\b(what'?s new|new feature|now support|changelog|release notes|you can now|introducing|weekly digest|roundup|newsletter)\b/i;
const FILING_LOCAL = /^(shipping|shipment|orders?|billing|receipts?|invoices?|payments?|tracking)/i;
const TICKET =
  /\b(boarding pass|itinerary|e-?ticket|confirmation number|booking\s*(ref|reference|#)|reservation)\b/i;
const CALENDAR = /\b(invitation|accepted:|declined:|tentative:|canceled event|calendar)\b/i;

type CacheEntry = { key: string; bucket: Z8lBucket };
const cache = new WeakMap<Conversation, CacheEntry>();

export function gmailTabToBucket(tab: InboxTab): Z8lBucket {
  if (tab === "updates") return "paperTrail";
  if (tab === "primary") return "imbox";
  return "feed";
}

export function z8lBucketToGmailTab(bucket: Z8lBucket): InboxTab {
  if (bucket === "imbox") return "primary";
  if (bucket === "paperTrail") return "updates";
  return "promotions";
}

/** Sidebar lists are Gmail categories. A leftover z8l bucket opens the matching category. */
export function resolveNav(nav: Nav, _mode: InboxSortMode): Nav {
  if (nav.kind === "z8l") return { kind: "tab", tab: z8lBucketToGmailTab(nav.bucket) };
  return nav;
}

export function navForInboxShortcut(id: "primary" | "social" | "promotions" | "updates" | "forums", _mode: InboxSortMode): Nav {
  return { kind: "tab", tab: id };
}

export function z8lBucketLabel(bucket: Z8lBucket): string {
  return Z8L_BUCKETS.find((item) => item.id === bucket)?.label ?? bucket;
}

export function shortcutNavLabel(id: string, _mode: InboxSortMode): string | null {
  if (id === "navPrimary") return "Inbox";
  if (id === "navSocial") return "Social";
  if (id === "navUpdates") return "Updates";
  if (id === "navPromotions") return "Promotions";
  if (id === "navForums") return "Forums";
  return null;
}

export function z8lBucketFor(conversation: Conversation, messages: Message[] = []): Z8lBucket {
  if (messages.length === 0) messages = faceMessages(conversation);
  const last = messages.at(-1);
  const key = `${conversation.inboxTab ?? ""}|${conversation.subject}|${conversation.lastMessageAt}|${messages.length}|${last?.id ?? ""}`;
  const hit = cache.get(conversation);
  if (hit?.key === key) return hit.bucket;
  const bucket = classify(conversation, messages);
  cache.set(conversation, { key, bucket });
  return bucket;
}

function classify(conversation: Conversation, messages: Message[]): Z8lBucket {
  const subject = conversation.subject ?? "";
  const froms = messages.map((message) => message.from);
  if (froms.length === 0) froms.push(...conversation.participantEmails);
  const lastFrom = froms.at(-1) ?? "";
  const bodies = messages.slice(-4).map((message) => messageExtractText(message));
  const rawText = `${subject}\n${bodies.join("\n")}`;
  const visibleBodies = bodies.map(stripQuotedHistory);
  const visible = `${subject}\n${visibleBodies.join("\n")}`;
  const lastVisible = visibleBodies.at(-1) ?? "";
  const chips = extractFromText(lastVisible, { subject, from: lastFrom });
  const lastAutomated = looksAutomatedEmail(lastFrom) || filingLocal(lastFrom);
  const marketing = marketingHitCount(visible);
  const transactional = looksTransactional(subject, visible);
  const filing =
    looksLikeFilingSlip(lastVisible, subject) || chips.some((chip) => chip.kind === "otp" || chip.kind === "tracking");
  const ticket = TICKET.test(visible) || CALENDAR.test(subject);
  const product = PRODUCT_NEWS.test(visible);
  const tab = conversation.inboxTab;
  const humanConversation = looksLikeHumanConversation({
    froms,
    subject,
    text: rawText,
    messageCount: messages.length,
  });
  const newsletter = looksLikeNewsletter({
    from: lastFrom,
    subject,
    text: visible,
    marketing,
    product,
    automated: lastAutomated,
  });

  let paper = 0;
  let feed = 0;
  let imbox = 0;

  if (tab === "updates") paper += 2;
  if (tab === "primary") imbox += 2;
  if ((tab === "promotions" || tab === "social" || tab === "forums") && !(humanConversation && !newsletter)) {
    feed += 3;
  }

  if (filing) paper += 4;
  if (transactional) paper += 3;
  if (ticket) paper += 3;
  if (chips.some((chip) => chip.kind === "amount") && (transactional || tab === "updates")) paper += 2;
  if (lastAutomated && (transactional || filing || ticket)) paper += 2;

  if (marketing >= 2) feed += 3;
  else if (marketing >= 1 && !humanConversation) feed += 2;
  if (product && !humanConversation) feed += 3;
  if (lastAutomated && !transactional && !filing && !ticket) feed += 2;
  if (tab === "updates" && lastAutomated && !transactional && !filing && !ticket) feed += 2;

  if (!lastAutomated) imbox += 2;
  if (humanConversation) imbox += 3;
  if (tab === "primary" && !lastAutomated && !filing && marketing === 0) imbox += 2;
  if (messages.length >= 2 && !lastAutomated) imbox += 1;

  let bucket: Z8lBucket = "imbox";
  if (paper >= feed && paper >= imbox && paper >= 3) bucket = "paperTrail";
  else if (feed >= paper && feed >= imbox && feed >= 3) bucket = "feed";
  else if (paper > imbox && paper >= 2) bucket = "paperTrail";
  else if (feed > imbox && feed >= 2) bucket = "feed";

  if (bucket === "feed" && humanConversation && !newsletter) {
    return paper >= 3 ? "paperTrail" : "imbox";
  }
  return bucket;
}

function looksLikeNewsletter(args: {
  from: string;
  subject: string;
  text: string;
  marketing: number;
  product: boolean;
  automated: boolean;
}): boolean {
  if (args.automated && (args.marketing >= 1 || args.product)) return true;
  if (args.marketing >= 2 && args.product) return true;
  if (/\b(weekly digest|daily digest|roundup|newsletter)\b/i.test(`${args.subject}\n${args.text}`)) return true;
  if (args.marketing >= 2 && !looksLikeHumanMailbox(args.from)) return true;
  return false;
}

function filingLocal(email: string): boolean {
  const at = email.lastIndexOf("@");
  const local = (at > 0 ? email.slice(0, at) : email).toLowerCase();
  return FILING_LOCAL.test(local);
}

export function mailboxBackLabel(
  nav: Nav,
  labels: GmailLabel[],
  mode: InboxSortMode,
  searchQuery = "",
): string {
  if (searchQuery.trim()) return "Back";
  return mailboxListTitle(nav, labels, mode);
}

export function mailboxListTitle(
  nav: Nav,
  labels: GmailLabel[],
  mode: InboxSortMode,
): string {
  const resolved = resolveNav(nav, mode);
  if (resolved.kind === "unread") return "Unread";
  if (resolved.kind === "waiting") return "Waiting";
  if (resolved.kind === "todo") return "To do";
  if (resolved.kind === "snoozed") return "Snoozed";
  if (resolved.kind === "scheduled") return "Scheduled";
  if (resolved.kind === "all") return "All Mail";
  if (resolved.kind === "z8l") return z8lBucketLabel(resolved.bucket);
  if (resolved.kind === "tab") {
    return resolved.tab === "primary" ? "Inbox" : resolved.tab[0].toUpperCase() + resolved.tab.slice(1);
  }
  if (resolved.kind === "label") {
    return labels.find((label) => label.id === resolved.id)?.name ?? "Label";
  }
  return resolved.mailbox[0].toUpperCase() + resolved.mailbox.slice(1);
}
