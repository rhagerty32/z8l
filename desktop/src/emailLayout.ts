import { splitHtmlQuote, splitPlainQuote } from "./emailPeel.ts";

/** Hints that sharpen invoice / marketing detection without relying on HTML alone. */
export type RichLayoutHints = {
  subject?: string;
  /** Peeled plain-text body — used for keywords when HTML text is sparse. */
  plainBody?: string;
  /** Sender mailbox — human Outlook replies stay chat bubbles. */
  from?: string;
};

const TRANSACTION_SUBJECT =
  /\b(invoice|tax\s*invoice|e-?receipt|receipt|billing\s+statement|account\s+statement|e-?statement|order\s*(confirmation|#|no\.?|number)|payment\s+(received|confirmation|receipt)|purchase\s+(confirmation|receipt)|shipping\s+(confirmation|update)|your\s+(order|bill|receipt|invoice)|amount\s+due|refund\s+(confirmation|receipt)|out\s+for\s+delivery|package\s+(delivered|shipped)|monthly\s+bill|bill\s+from|gift\s+card)\b/i;

const TRANSACTION_BODY =
  /\b(invoice\s*(#|no\.?|number)|receipt\s*(#|no\.?|number)|amount\s+due|balance\s+due|billed\s+to|order\s*(#|no\.?|number)|payment\s+of\s+\$|view\s+your\s+(invoice|receipt)|download\s+(your\s+)?(invoice|receipt)|transaction\s+(id|#)|account\s+statement|tax\s+invoice|gift\s+card\s+has\s+arrived|redeem\s+\$|document has been completed)\b/i;

const MARKETING =
  /unsubscribe|un-subscribe|opt[-\s]?out|view\s+(this\s+)?(email\s+)?in\s+(your\s+)?browser|view\s+as\s+(a\s+)?web\s*page|manage\s+(your\s+)?(email\s+)?preferences|update\s+your\s+preferences|email\s+preferences|too\s+many\s+emails|safeunsubscribe|list-unsubscribe/i;

const WEEKDAY = "Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:rs(?:day)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?";

/** Outlook reply headers — "From: … Sent: Thursday, August 27, 2026". */
const OUTLOOK_FROM_SENT = new RegExp(
  `\\bFrom:\\s+\\S[\\s\\S]{0,200}?\\bSent:\\s+(?:${WEEKDAY})\\b`,
  "i",
);

const GMAIL_WROTE = new RegExp(
  `\\bOn\\s+(?:${WEEKDAY})\\b[^\\n]{0,80}?(?:\\d{4}|<[^>\\s]+@[^>\\s]+>)[^\\n]{0,80}?\\bwrote:`,
  "i",
);

const ROLE_LOCAL =
  /^(info|hello|hi|hey|team|news|newsletter|support|help|billing|invoices?|receipts?|orders?|shipping|shipment|noreply|no-?reply|notifications?|notify|mailer|updates?|digest|contact|sales|marketing|promo|offers?|alerts?|mail|email|feedback|success|bookings?|calendar|invites?|robot|bots?|daemon|bounce|postmaster|do-?not-?reply|payments?|tracking|rewards?|gifts?|compliance)$/i;

/** First label of reward.example.com, notify.vendor.test, and similar mail hosts. */
const SERVICE_SUBDOMAIN =
  /^(reward|rewards|notify|notifications|mailer|bounce|noreply|no-?reply|donotreply)$/i;

/** Word/Outlook compose chrome. The xmlns:w office:word namespace is also used by designed
 * transactional templates, so it is not a compose signal on its own. */
const OUTLOOK_COMPOSE = /WordSection|MsoNormal|class=["']?Mso/i;

/**
 * True when HTML is a designed layout (invoice, receipt, marketing) that should
 * render as a full document — not a flattened chat bubble.
 *
 * Combines several weak signals. A short reply that happens to include one
 * table stays a bubble.
 */
export function looksTransactional(subject: string, text: string): boolean {
  return TRANSACTION_SUBJECT.test(subject) || TRANSACTION_BODY.test(`${subject}\n${text}`);
}

/** Distinct marketing phrases, so one footer copied into body and HTML still counts once. */
export function marketingHitCount(text: string): number {
  const global = new RegExp(MARKETING.source, MARKETING.flags.includes("g") ? MARKETING.flags : `${MARKETING.flags}g`);
  const seen = new Set<string>();
  for (const match of text.matchAll(global)) {
    const key = match[0].replace(/\s+/g, " ").trim().toLowerCase();
    if (key) seen.add(key);
  }
  return seen.size;
}

export function looksLikeQuotedConversation(text: string): boolean {
  return OUTLOOK_FROM_SENT.test(text) || GMAIL_WROTE.test(text);
}

/** Drop Outlook/Gmail quoted history so leftover dates and footers do not score the new reply. */
export function stripQuotedHistory(text: string): string {
  return splitPlainQuote(text).visible.trim();
}

/**
 * Product mailboxes look like dse_na3 or a2p10dlc. A trailing number on a name
 * (jane2, ryan32) is still a person.
 */
function looksLikeServiceLocal(local: string): boolean {
  // dse_na3, notify_1 — a separator plus a digit.
  if (/[_-].*\d|\d.*[_-]/.test(local)) return true;
  // a2p10dlc — two digit runs mixed with letters. jane2 and jane2smith stay people.
  if (!/[a-z]/i.test(local)) return false;
  return (local.match(/\d+/g) ?? []).length >= 2;
}

function isAutomatedMailbox(email: string): boolean {
  const key = email.trim().toLowerCase();
  const at = key.lastIndexOf("@");
  if (at <= 0) return true;
  const local = key.slice(0, at);
  const domain = key.slice(at + 1);
  if (/(?:^|[._+-])(noreply|no-reply|no_reply|donotreply|mailer-daemon|newsletter|digest)(?:[._+-]|$)/i.test(local)) {
    return true;
  }
  if (looksLikeServiceLocal(local)) return true;
  const labels = domain.split(".");
  if (labels.length >= 3 && SERVICE_SUBDOMAIN.test(labels[0] ?? "")) return true;
  if (domain.endsWith("linkedin.com") && (local === "updates" || local.startsWith("messages-") || local.includes("noreply"))) {
    return true;
  }
  if (domain.endsWith("linear.app") || domain.endsWith(".github.com") || domain === "notifications.github.com") return true;
  return false;
}

export function looksLikeHumanMailbox(email: string): boolean {
  const key = email.trim().toLowerCase();
  const at = key.lastIndexOf("@");
  if (at <= 0) return false;
  if (isAutomatedMailbox(key)) return false;
  const local = (key.slice(0, at).split("+")[0] ?? "").trim();
  if (!local || ROLE_LOCAL.test(local)) return false;
  if (local.includes("noreply") || local.includes("no-reply") || local.includes("newsletter")) return false;
  if (/\b(shipping|shipment|tracking|billing|invoice|receipt|notify|mailer|reward)\b/i.test(local.replace(/[-_.]/g, " "))) {
    return false;
  }
  return /[a-z]/i.test(local);
}

export function looksLikeHumanConversation(args: {
  froms: string[];
  subject: string;
  text: string;
  messageCount: number;
}): boolean {
  const froms = args.froms.filter(Boolean);
  if (!froms.some(looksLikeHumanMailbox)) return false;
  const last = froms.at(-1) ?? "";
  if (isAutomatedMailbox(last) && !looksLikeHumanMailbox(last)) return false;
  if (looksLikeQuotedConversation(args.text)) return true;
  if (args.messageCount >= 2) return true;
  if (/^re\s*:/i.test(args.subject.trim())) return true;
  return looksLikeHumanMailbox(last);
}

export function isRichLayoutEmail(html: string, hints?: RichLayoutHints): boolean {
  try {
    return detectRichLayout(html, hints);
  } catch {
    return false;
  }
}

function htmlWithoutQuotedHistory(html: string): string {
  const { visible } = splitHtmlQuote(html);
  return visible || html;
}

function detectRichLayout(html: string, hints?: RichLayoutHints): boolean {
  const raw = html.trim();
  if (raw.length < 80) return false;
  const source = htmlWithoutQuotedHistory(raw);
  if (source.length < 80) return false;

  const doc = new DOMParser().parseFromString(source, "text/html");
  const root = doc.body ?? doc.documentElement;
  if (!root) return false;

  const tables = [...root.querySelectorAll("table")];
  const tableCount = tables.length;
  const nestedDepth = tableNestDepth(root);
  const presentationTables = [...root.querySelectorAll("table")].filter(
    (table) => (table.getAttribute("role") ?? "").toLowerCase() === "presentation",
  ).length;
  const spacers = countSpacers(root);
  const fixedWidths = countFixedLayoutWidths(root);
  const bgcolors = countBgcolors(root);
  const alignCenters = [...root.querySelectorAll("[align]")].filter((el) =>
    /center|centre/i.test(el.getAttribute("align") ?? ""),
  ).length;
  const mso = /<!--\s*\[if\s+(?:mso|IE)/i.test(source);

  const images = contentImages(root);
  const remoteImages = images.filter((img) => isRemoteContentImage(img)).length;
  const logoHero = hasLogoHero(images);
  // A designed poster is real HTML even when the from-address looks like a person.
  if (isPosterLayout(root, images)) return true;
  // MJML / Outlook-framework templates are documents, not chat bubbles.
  if (isMjmlTemplate(source, presentationTables, nestedDepth)) return true;

  const fullText = (root.textContent ?? "").replace(/\s+/g, " ").trim();
  const text = stripQuotedHistory(fullText);
  const textLen = text.length;
  const htmlLen = source.length;
  const visiblePlain = hints?.plainBody ? stripQuotedHistory(hints.plainBody) : "";
  const haystack = `${hints?.subject ?? ""}\n${visiblePlain}\n${text}`;
  const subjectHit = TRANSACTION_SUBJECT.test(hints?.subject ?? "");
  const bodyHit = TRANSACTION_BODY.test(haystack);
  const marketingHits = marketingHitCount(haystack);

  const chromeHeavy = htmlLen > 2500 && textLen / htmlLen < 0.18;
  const outlookCompose = OUTLOOK_COMPOSE.test(raw) || OUTLOOK_COMPOSE.test(source);
  const quotedConvo = looksLikeQuotedConversation(`${visiblePlain}\n${fullText}`) || looksLikeQuotedConversation(raw);
  const humanSender = hints?.from ? looksLikeHumanMailbox(hints.from) : false;
  const humanReply = quotedConvo || humanSender;

  let layout = 0;
  if (nestedDepth >= 3) layout += 3;
  else if (nestedDepth >= 2) layout += 2;
  if (tableCount >= 6) layout += 2;
  else if (tableCount >= 3) layout += 1;
  if (spacers >= 2) layout += 3;
  else if (spacers >= 1) layout += 2;
  if (fixedWidths >= 2) layout += 2;
  else if (fixedWidths >= 1) layout += 1;
  if (bgcolors >= 4) layout += 2;
  else if (bgcolors >= 2) layout += 1;
  if (alignCenters >= 4) layout += 1;
  if (presentationTables >= 1) layout += 2;
  if (mso) layout += 2;

  let imagesScore = 0;
  if (remoteImages >= 8) imagesScore += 3;
  else if (remoteImages >= 4) imagesScore += 2;
  else if (remoteImages >= 2) imagesScore += 1;
  if (logoHero) imagesScore += 2;

  const transactional = bodyHit ? 2 + (subjectHit ? 1 : 0) : subjectHit ? 1 : 0;
  const marketing = marketingHits >= 2 ? 3 : marketingHits >= 1 ? 2 : 0;
  const chrome = chromeHeavy ? 2 + (htmlLen > 8000 && textLen < 800 ? 1 : 0) : 0;
  const newsletterStrong = marketing >= 2 && (imagesScore >= 2 || layout >= 4 || /\b(newsletter|digest|roundup)\b/i.test(haystack));

  if (
    isThinConversation({
      textLen,
      tableCount,
      nestedDepth,
      remoteImages,
      spacers,
      transactional: transactional >= 2 || marketing >= 2,
    })
  ) {
    return false;
  }

  // People on Outlook/Word: table chrome and quoted "Sent:" dates are not a marketing card.
  if (humanReply && !newsletterStrong && transactional < 2) {
    return false;
  }

  if (transactional >= 2 && (layout >= 2 || imagesScore >= 2 || chrome >= 2)) return true;
  if (marketing >= 2 && (layout >= 2 || imagesScore >= 2 || chrome >= 2)) return true;
  if (!humanReply && !outlookCompose && layout >= 6) return true;
  if (!humanReply && !outlookCompose && layout >= 4 && (imagesScore >= 2 || chrome >= 2)) return true;
  if (imagesScore >= 3 && chrome >= 2) return true;
  if (!humanReply && layout + imagesScore + transactional + marketing + chrome >= 8 && layout >= 3) return true;
  return false;
}

function isThinConversation(args: {
  textLen: number;
  tableCount: number;
  nestedDepth: number;
  remoteImages: number;
  spacers: number;
  transactional: boolean;
}): boolean {
  if (args.transactional) return false;
  if (args.spacers > 0) return false;
  if (args.remoteImages >= 3) return false;
  if (args.nestedDepth >= 3) return false;
  if (args.tableCount >= 5) return false;
  // Outlook / Gmail often wrap a short reply in one or two tables.
  return args.textLen < 480 && args.tableCount <= 3 && args.nestedDepth <= 2 && args.remoteImages <= 2;
}

function tableNestDepth(root: Element): number {
  let max = 0;
  const walk = (el: Element, depth: number) => {
    const next = el.tagName === "TABLE" ? depth + 1 : depth;
    if (next > max) max = next;
    for (const child of el.children) walk(child, next);
  };
  walk(root, 0);
  return max;
}

function countSpacers(root: Element): number {
  let n = 0;
  for (const img of root.querySelectorAll("img")) {
    const src = (img.getAttribute("src") ?? "").trim();
    const width = parseDim(img.getAttribute("width")) ?? parseDim(styleValue(img, "width"));
    const height = parseDim(img.getAttribute("height")) ?? parseDim(styleValue(img, "height"));
    if (width !== null && height !== null && width <= 2 && height <= 2) {
      n += 1;
      continue;
    }
    if (/spacer|pixel|blank|transparent|tracking/i.test(src)) n += 1;
  }
  return n;
}

function countFixedLayoutWidths(root: Element): number {
  let n = 0;
  for (const el of root.querySelectorAll("table, td, th, div")) {
    const attr = el.getAttribute("width");
    if (attr && /^\d{3,4}$/.test(attr) && Number(attr) >= 400) {
      n += 1;
      continue;
    }
    const style = styleValue(el, "width");
    const px = style ? parseDim(style) : null;
    if (px !== null && px >= 400 && /px/i.test(style ?? "")) n += 1;
  }
  return n;
}

function countBgcolors(root: Element): number {
  let n = root.querySelectorAll("[bgcolor], [background]").length;
  for (const el of root.querySelectorAll("table, td, th, div")) {
    const bg = styleValue(el, "background") ?? styleValue(el, "background-color");
    if (bg && !/transparent|inherit|none/i.test(bg)) n += 1;
  }
  return n;
}

/** MJML columns plus a presentation table — a designed notification, not a reply. */
function isMjmlTemplate(source: string, presentationTables: number, nestedDepth: number): boolean {
  if (presentationTables < 1) return false;
  if (!/\bmj-column-[\w-]+|outlook-group-fix/i.test(source)) return false;
  return nestedDepth >= 2 || presentationTables >= 2;
}

/** Images in a Gmail/Outlook card are contact chrome, not a marketing poster. */
function contentImages(root: Element): Element[] {
  return [...root.querySelectorAll("img")].filter((img) => !isInsideSignature(img));
}

function isInsideSignature(el: Element): boolean {
  let node: Element | null = el;
  while (node) {
    const id = (node.id ?? "").toLowerCase();
    const cls = (node.getAttribute("class") ?? "").toLowerCase();
    const smart = (node.getAttribute("data-smartmail") ?? "").toLowerCase();
    if (smart === "gmail_signature") return true;
    if (id === "signature" || /(^|[_-])signature$/.test(id)) return true;
    if (/\b(gmail_signature|moz-signature|apple-mail-signature|hs_signature)\b/.test(cls)) return true;
    node = node.parentElement;
  }
  return false;
}

/** Logo plus hero, or a stack of tracked images. A presentation table alone is layout, not a poster. */
function isPosterLayout(_root: Element, images: Element[]): boolean {
  if (hasPosterLogoHero(images)) return true;
  return images.filter((img) => isTrackedImageLink(img)).length >= 3;
}

function isTrackedImageLink(img: Element): boolean {
  if (!isRemoteContentImage(img)) return false;
  const link = img.closest("a");
  if (!link || link.tagName !== "A") return false;
  const text = (link.textContent ?? "").replace(/\s+/g, " ").trim();
  const alt = (img.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim();
  return !text || text === alt;
}

function hasPosterLogoHero(images: Element[]): boolean {
  let logo: Element | null = null;
  let hero: Element | null = null;
  for (const img of images) {
    if (!isRemoteContentImage(img)) continue;
    const src = img.getAttribute("src") ?? "";
    const alt = img.getAttribute("alt") ?? "";
    const width = parseDim(img.getAttribute("width")) ?? parseDim(styleValue(img, "width"));
    const height = parseDim(img.getAttribute("height")) ?? parseDim(styleValue(img, "height"));
    const named = /logo|brand|wordmark|lockup/i.test(`${src} ${alt}`);
    const bar = width !== null && height !== null && height <= 96 && width >= 140 && width > height * 1.4;
    const heroSize = (width !== null && width >= 360) || (height !== null && height >= 160 && !(bar));
    if ((named || bar) && !logo) logo = img;
    // A square signature logo is not also the hero. A poster has two images.
    if (heroSize && !bar && img !== logo) hero = img;
  }
  return Boolean(logo && hero);
}

function isRemoteContentImage(img: Element): boolean {
  const src = (img.getAttribute("src") ?? "").trim().toLowerCase();
  if (!src || src.startsWith("cid:") || src.startsWith("data:")) return false;
  const width = parseDim(img.getAttribute("width")) ?? parseDim(styleValue(img, "width"));
  const height = parseDim(img.getAttribute("height")) ?? parseDim(styleValue(img, "height"));
  if (width !== null && height !== null && width <= 2 && height <= 2) return false;
  if (/spacer|pixel|blank|transparent|tracking/i.test(src)) return false;
  return src.startsWith("https:") || src.startsWith("http:") || src.startsWith("//");
}

function hasLogoHero(images: Element[]): boolean {
  let logo = false;
  let hero = false;
  for (const img of images) {
    if (!isRemoteContentImage(img)) continue;
    const src = img.getAttribute("src") ?? "";
    const alt = img.getAttribute("alt") ?? "";
    const width = parseDim(img.getAttribute("width")) ?? parseDim(styleValue(img, "width"));
    const height = parseDim(img.getAttribute("height")) ?? parseDim(styleValue(img, "height"));
    if (/logo|brand|header/i.test(`${src} ${alt}`) || (width !== null && width <= 200) || (height !== null && height <= 80)) {
      logo = true;
    }
    if ((width !== null && width >= 400) || (height !== null && height >= 180)) hero = true;
  }
  return logo && hero;
}

function parseDim(value: string | null): number | null {
  if (!value) return null;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : null;
}

function styleValue(el: Element, prop: string): string | null {
  const style = el.getAttribute("style");
  if (!style) return null;
  const match = style.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i"));
  return match?.[1]?.trim() ?? null;
}
