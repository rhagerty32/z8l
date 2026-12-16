/**
 * Google Workspace eSignature mail, read from the message Google sends
 * (esignature-noreply@google.com). The card uses the same states the email uses:
 * request, reminder, one signature, everyone done, signed copy, rejected, canceled.
 */

export type EsignState = "request" | "reminder" | "signed" | "completed" | "ready" | "rejected" | "canceled";

export type EsignRole = "requester" | "pending" | "signed" | "rejected" | "canceled";

export type EsignPerson = {
  name: string;
  email?: string;
  role: EsignRole;
  photo?: string;
  /** When the request email went out. The same time for every signer on that request. */
  requestedAt?: string;
  /** When the email arrived that first showed this person as signed. */
  signedAt?: string;
  /** When the email arrived that rejected or canceled this person. */
  closedAt?: string;
};

export type EsignNotice = {
  state: EsignState;
  /** PDF name, without Google's " - M/D/YY, h:mm PM" stamp. */
  title: string;
  youRequested: boolean;
  /** This copy still asks the reader to sign. */
  needsYou: boolean;
  people: EsignPerson[];
  /** Signers named in "requested an eSignature from N people", when the row is short. */
  signerCount?: number;
  note?: string;
  actionLabel?: string;
  actionUrl?: string;
  /** Drive file id from the Open link, when the mail includes one. */
  fileId?: string;
  summary: string;
  driveLine?: string;
  statusLabel: string;
  statusKind: "needs-you" | "waiting" | "reminder" | "progress" | "complete" | "ready" | "rejected" | "canceled";
};

export type EsignSource = {
  from?: string;
  fromName?: string;
  subject?: string;
  body?: string;
  html?: string;
};

const VIA = /\s*\(via Google Workspace eSignatures\)\s*$/i;
const STAMP = /\s+-\s+\d{1,2}\/\d{1,2}\/\d{2},\s+\d{1,2}:\d{2}\s*(?:[AP]M)\s*$/i;
const FOOTER = /you received this email because you are involved in an eSignature on a file in Google Drive/i;
const BLOCK_SENDER = /if you don't want to receive files from this person,\s*block the sender from Drive/i;

const HEADLINES: { state: EsignState; re: RegExp }[] = [
  { state: "ready", re: /eSigned Document Ready/i },
  { state: "rejected", re: /eSignature (?:request )?(?:rejected|declined)/i },
  { state: "canceled", re: /eSignature (?:request )?cancell?ed/i },
  { state: "reminder", re: /eSignature reminder|reminder:\s*eSignature request|reminder to sign/i },
  { state: "signed", re: /eSignature signed/i },
  { state: "completed", re: /eSignature completed/i },
  { state: "request", re: /New eSignature request/i },
];

export function esignSenderName(fromName: string | undefined, from: string | undefined): string {
  const raw = (fromName || "").replace(VIA, "").trim();
  if (raw) return raw;
  const address = (from || "").trim();
  if (address && address.toLowerCase() !== "esignature-noreply@google.com") return address;
  return "Google eSignature";
}

/** Document name from `eSignature request for "…"` or `eSigned Document Ready: "…"`. */
export function esignDocumentTitle(subject: string | undefined): string | null {
  const text = (subject ?? "").trim();
  const match = text.match(/^(?:eSignature request for|eSigned Document Ready:)\s*["“](.+)["”]\s*$/i);
  if (!match) return null;
  const name = match[1].replace(STAMP, "").trim();
  return name || match[1].trim();
}

export function parseEsignNotice(source: EsignSource): EsignNotice | null {
  if (!isEsignSource(source)) return null;
  const html = source.html ?? "";
  const plain = plainText(source.body ?? "", html);
  const blob = `${source.subject ?? ""}\n${plain}`;
  const title = esignDocumentTitle(source.subject) || "";
  let state = headlineState(blob);
  if (!state && /^eSigned Document Ready\b/i.test(source.subject ?? "")) state = "ready";
  if (!state && esignDocumentTitle(source.subject) && /you requested an eSignature|has requested your eSignature/i.test(plain)) state = "request";
  if (!state && /you requested an eSignature on this document/i.test(plain)) state = "request";
  if (!state && /has requested your eSignature/i.test(plain)) state = "request";
  if (!state && /has completed the eSignature request/i.test(plain)) state = "signed";
  if (/a copy of the signed document is attached/i.test(plain)) state = "ready";
  if (/this is a reminder\b|reminder to (?:sign|complete)/i.test(plain) && (state === "request" || state == null)) state = "reminder";
  if (!state) return null;

  const youRequested = /you requested an eSignature/i.test(plain);
  const askedYou = /has requested your eSignature/i.test(plain);
  const action = actionFrom(html, plain);
  const needsYou = state === "rejected" || state === "canceled" || state === "ready" || state === "completed"
    ? false
    : askedYou || action.label === "Sign" || action.label === "Open to sign" || state === "reminder";

  const people = partiesFrom(html, plain, source, youRequested);
  const signerCount = signerCountFrom(html) ?? signerCountFrom(`${source.subject ?? ""}\n${plain}`);
  const note = noteFrom(plain);
  const driveLine = /added to your Google Drive/i.test(plain)
    ? "Google added the signed file to Drive."
    : /stored in your Google Drive/i.test(plain)
      ? "The signed file is in Drive."
      : undefined;

  const notice: EsignNotice = {
    state,
    title,
    youRequested,
    needsYou,
    people,
    signerCount,
    note,
    actionLabel: action.label,
    actionUrl: action.url,
    fileId: fileIdFrom(action.url),
    summary: "",
    driveLine,
    statusLabel: "",
    statusKind: "waiting",
  };
  const status = statusFor(notice);
  notice.statusLabel = status.label;
  notice.statusKind = status.kind;
  notice.summary = summaryFor(notice);
  return notice;
}

export type EsignMark = {
  signed: number;
  total: number;
  kind: "progress" | "complete" | "needs-you" | "rejected" | "canceled";
  /** Short row label, such as "1 of 2" or "Rejected". */
  label: string;
};

/** Saved on the conversation so the list pie does not wait for the thread to open. */
export type ConversationEsign = {
  signed: number;
  total: number;
  kind: EsignMark["kind"];
  label: string;
  title?: string;
  /** Newest message id included in this rollup. A newer id means the face is stale. */
  through?: string;
};

/** How far this file has gotten, from the merged card or from one email. */
export function esignMark(notice: EsignNotice): EsignMark {
  const signers = notice.people.filter((person) => person.role !== "requester");
  const signed = signers.filter((person) => person.role === "signed").length;
  const total = Math.max(signers.length, notice.signerCount ?? 0);
  if (notice.state === "rejected") return { signed, total: Math.max(total, 1), kind: "rejected", label: "Rejected" };
  if (notice.state === "canceled") return { signed, total: Math.max(total, 1), kind: "canceled", label: "Canceled" };
  if (notice.state === "completed" || notice.state === "ready") {
    const all = Math.max(total, signed, 1);
    return { signed: all, total: all, kind: "complete", label: `${all} of ${all}` };
  }
  if (total === 0) {
    return notice.needsYou
      ? { signed: 0, total: 1, kind: "needs-you", label: "Needs you" }
      : { signed: 0, total: 1, kind: "progress", label: "Waiting" };
  }
  const done = Math.min(signed, total);
  if (notice.needsYou) return { signed: done, total, kind: "needs-you", label: `${done} of ${total}` };
  return { signed: done, total, kind: "progress", label: `${done} of ${total}` };
}

/** The latest card for the file in this thread. */
export function esignThreadNotice(messages: readonly EsignThreadMessage[], subject?: string): EsignNotice | null {
  const events: { message: EsignThreadMessage; notice: EsignNotice; index: number }[] = [];
  messages.forEach((message, index) => {
    const notice = noticeFor(message, subject);
    if (notice) events.push({ message, notice, index });
  });
  if (events.length === 0) return null;
  const newest = [...events].sort((a, b) => a.message.sentAt.localeCompare(b.message.sentAt) || a.index - b.index).at(-1);
  if (!newest) return null;
  const group = events.filter((event) => sameFile(event.notice, newest.notice));
  return mergeFile(group.map((event) => ({ notice: event.notice, sentAt: event.message.sentAt })));
}

/**
 * Progress from every message in the thread. A partial body is skipped so a snippet
 * cannot replace a count that was already computed from the full mail.
 */
export function conversationEsignFace(
  messages: readonly EsignThreadMessage[],
  subject: string,
): ConversationEsign | undefined {
  if (messages.length === 0 || messages.some((message) => message.isPartial)) return undefined;
  const notice = esignThreadNotice(messages, subject);
  if (!notice) return undefined;
  const mark = esignMark(notice);
  const title = notice.title.trim();
  const newest = [...messages].sort((a, b) => a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id)).at(-1);
  return {
    signed: mark.signed,
    total: mark.total,
    kind: mark.kind,
    label: mark.label,
    ...(title ? { title } : {}),
    ...(newest ? { through: newest.id } : {}),
  };
}

/** List row: document name, a short status, and the pie counts. */
export function presentEsignList(args: {
  subject: string;
  preview: string;
  localTitle?: string | null;
  messages?: readonly EsignThreadMessage[];
  /** Face saved on the conversation. Used when the full thread is not in memory. */
  stored?: ConversationEsign | null;
}): { title?: string; preview: string; mark: EsignMark } | null {
  const messages = args.messages ?? [];
  const complete = messages.length > 0 && messages.every((message) => !message.isPartial);
  const fromThread = complete ? esignThreadNotice(messages, args.subject) : null;
  if (!fromThread && args.stored) {
    const title = args.localTitle?.trim() ? undefined : args.stored.title || esignDocumentTitle(args.subject) || undefined;
    return {
      title,
      preview: args.stored.label,
      mark: {
        signed: args.stored.signed,
        total: args.stored.total,
        kind: args.stored.kind,
        label: args.stored.label,
      },
    };
  }
  const notice = fromThread ?? parseEsignNotice({ subject: args.subject, body: args.preview });
  if (!notice) return null;
  const title = args.localTitle?.trim() ? undefined : fromThread?.title || esignDocumentTitle(args.subject) || notice.title || undefined;
  return { title, preview: esignListLine(notice), mark: esignMark(notice) };
}

export function esignListLine(notice: EsignNotice): string {
  if (notice.state === "ready") return "Signed copy is ready";
  if (notice.state === "completed") return "Everyone signed";
  if (notice.state === "rejected") {
    const who = actorName(notice, "rejected");
    return who ? `${who} rejected this` : "Request rejected";
  }
  if (notice.state === "canceled") return "Request canceled";
  if (notice.state === "reminder" || notice.needsYou) return "Needs your signature";
  if (notice.state === "signed") {
    const who = actorName(notice, "signed");
    return who ? `${who} signed` : "A signer finished";
  }
  if (notice.youRequested) {
    const n = waitingCount(notice);
    return n > 0 ? `Waiting on ${n}` : "Waiting for signatures";
  }
  return "Signature requested";
}

function isEsignSource(source: EsignSource): boolean {
  const from = (source.from ?? "").toLowerCase();
  if (from === "esignature-noreply@google.com") return true;
  if (VIA.test(source.fromName ?? "")) return true;
  if (esignDocumentTitle(source.subject)) return true;
  if (/^eSigned Document Ready\b/i.test(source.subject ?? "")) return true;
  const blob = `${source.body ?? ""}\n${source.html ?? ""}`;
  return FOOTER.test(blob);
}

function headlineState(text: string): EsignState | null {
  for (const item of HEADLINES) {
    if (item.re.test(text)) return item.state;
  }
  return null;
}

function plainText(body: string, html: string): string {
  const fromBody = body.replace(/<[^>]+>/g, " ");
  const fromHtml = html
    ? html
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<a\b[^>]*>\s*(Open to sign|Sign|Open|View)\s*<\/a>/gi, " $1 ")
        .replace(/<[^>]+>/g, " ")
    : "";
  return decodeAttr(`${fromBody}\n${fromHtml}`)
    .replace(/\u00a0/g, " ")
    .replace(BLOCK_SENDER, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function actionFrom(html: string, plain: string): { label?: string; url?: string } {
  const link = html.match(/<a\b([^>]*?)>\s*(Open to sign|Sign|Open|View)\s*<\/a>/i);
  const label = link?.[2] || labelInPlain(plain);
  const href = link ? attr(link[1], "href") : undefined;
  const url = href && /^https:\/\//i.test(href) ? href : undefined;
  return { label: label || undefined, url };
}

function labelInPlain(plain: string): string | undefined {
  if (/Open to sign/i.test(plain)) return "Open to sign";
  if (/(?:^|\s)Sign(?:\s|$)/.test(plain)) return "Sign";
  if (/(?:^|\s)Open(?:\s|$)/.test(plain)) return "Open";
  if (/(?:^|\s)View(?:\s|$)/.test(plain)) return "View";
  return undefined;
}

function partiesFrom(html: string, plain: string, source: EsignSource, youRequested: boolean): EsignPerson[] {
  const found: EsignPerson[] = [];
  const tag = /<(?:div|img|span)\b([^>]*)>/gi;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(html))) {
    const attrs = match[1];
    const label = attr(attrs, "aria-label") || attr(attrs, "title") || attr(attrs, "alt") || "";
    const role = roleOf(label);
    if (!role) continue;
    const who = splitPerson(personText(label));
    if (!who.name) continue;
    const photo = photoFrom(attrs);
    found.push({ ...who, role, photo });
  }
  const people = dedupe(found);
  if (people.length > 0) return people;

  const sentence = actorFromSentence(plain);
  if (sentence) people.push(sentence);
  else if (youRequested) {
    const name = esignSenderName(source.fromName, source.from);
    if (name !== "Google eSignature") people.push({ name, role: "requester" });
  }
  return people;
}

function roleOf(label: string): EsignRole | null {
  if (/requested an eSignature/i.test(label)) return "requester";
  if (/signature pending/i.test(label)) return "pending";
  if (/\b(?:rejected|declined)\b/i.test(label)) return "rejected";
  if (/\bcancell?ed\b/i.test(label)) return "canceled";
  if (/\bsigned\b/i.test(label)) return "signed";
  return null;
}

function personText(label: string): string {
  return label
    .replace(/\s+requested an eSignature(?:\s+from\s+\d+\s+(?:people|person))?\.?$/i, "")
    .replace(/\s+signature pending\.?$/i, "")
    .replace(/\s+(?:has )?(?:rejected|declined)(?:\s+the\s+eSignature(?:\s+request)?)?\.?$/i, "")
    .replace(/\s+(?:has )?cancell?ed(?:\s+the\s+eSignature(?:\s+request)?)?\.?$/i, "")
    .replace(/\s+signed\.?$/i, "")
    .trim();
}

function splitPerson(raw: string): { name: string; email?: string } {
  const text = raw.trim();
  const wrapped = text.match(/^(.*?)\s*\(([^)\s]+@[^)\s]+)\)\s*$/);
  if (wrapped) {
    const email = wrapped[2].toLowerCase();
    return { name: wrapped[1].trim() || email, email };
  }
  if (/^[^\s@]+@[^\s@]+$/.test(text)) return { name: text, email: text.toLowerCase() };
  return { name: text };
}

function photoFrom(attrs: string): string | undefined {
  const style = attr(attrs, "style") ?? "";
  const url = style.match(/url\(\s*(['"]?)(https:\/\/lh3\.googleusercontent\.com\/[^)'"]+)\1\s*\)/i)?.[2];
  if (url) return url;
  const src = attr(attrs, "src");
  if (src && /googleusercontent\.com/i.test(src) && !/gstatic\.com/i.test(src)) return src;
  return undefined;
}

function dedupe(people: EsignPerson[]): EsignPerson[] {
  const out: EsignPerson[] = [];
  const seen = new Set<string>();
  for (const person of people) {
    const key = `${person.role}:${(person.email || person.name).toLowerCase()}`;
    if (seen.has(key)) {
      const prior = out.find((item) => `${item.role}:${(item.email || item.name).toLowerCase()}` === key);
      if (prior && !prior.photo && person.photo) prior.photo = person.photo;
      continue;
    }
    seen.add(key);
    out.push(person);
  }
  return out;
}

function actorFromSentence(plain: string): EsignPerson | null {
  const text = plain
    .replace(/\b\d+\s+(?=eSignature|New eSignature|eSigned)/gi, "")
    .replace(/eSigned Document Ready:?/gi, " ")
    .replace(/\b(?:New eSignature request|eSignature reminder|eSignature signed|eSignature completed|eSignature rejected|eSignature declined|eSignature cancell?ed|eSignature request cancell?ed|eSignature request rejected)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^\d+\s*/, "")
    .trim();
  const completed = text.match(/^(.{1,120}?) has completed the eSignature request/i);
  if (completed && !/^you\b/i.test(completed[1])) return { ...splitPerson(completed[1].trim()), role: "signed" };
  const asked = text.match(/^(.{1,120}?) has requested your eSignature/i);
  if (asked) return { ...splitPerson(asked[1].trim()), role: "requester" };
  const rejected = text.match(/^(.{1,120}?) (?:has )?(?:rejected|declined) (?:the |your )?eSignature/i);
  if (rejected && !/^you\b/i.test(rejected[1])) return { ...splitPerson(rejected[1].trim()), role: "rejected" };
  if (/^you cancell?ed (?:the |your )?eSignature/i.test(text)) return { name: "You", role: "canceled" };
  const canceled = text.match(/^(.{1,120}?) (?:has )?cancell?ed (?:the |your )?eSignature/i);
  if (canceled && !/^you\b/i.test(canceled[1])) return { ...splitPerson(canceled[1].trim()), role: "canceled" };
  return null;
}

function signerCountFrom(text: string): number | undefined {
  const match = text.match(/requested an eSignature from (\d+) (?:people|person)/i);
  if (!match) return undefined;
  const count = Number(match[1]);
  return Number.isFinite(count) && count > 0 ? count : undefined;
}

function noteFrom(plain: string): string | undefined {
  const match = plain.match(/on a document\s+["“]([^"”]{1,400})["”]/i);
  const note = match?.[1]?.trim();
  if (!note || BLOCK_SENDER.test(note)) return undefined;
  return note;
}

function signersOf(notice: EsignNotice): EsignPerson[] {
  return notice.people.filter((person) => person.role !== "requester");
}

function waitingCount(notice: EsignNotice): number {
  const signers = signersOf(notice);
  const pending = signers.filter((person) => person.role === "pending").length;
  if (pending > 0) return pending;
  if (notice.signerCount && notice.signerCount > 0) {
    const done = signers.filter((person) => person.role === "signed" || person.role === "rejected" || person.role === "canceled").length;
    return Math.max(0, notice.signerCount - done);
  }
  return 0;
}

function actorName(notice: EsignNotice, role: EsignRole): string | undefined {
  return notice.people.find((person) => person.role === role)?.name;
}

function statusFor(notice: EsignNotice): { label: string; kind: EsignNotice["statusKind"] } {
  if (notice.state === "rejected") return { label: "Rejected", kind: "rejected" };
  if (notice.state === "canceled") return { label: "Canceled", kind: "canceled" };
  if (notice.state === "ready") return { label: "Signed copy", kind: "ready" };
  if (notice.state === "completed") return { label: "Complete", kind: "complete" };
  if (notice.needsYou && notice.state === "reminder") return { label: "Reminder", kind: "reminder" };
  if (notice.needsYou) return { label: "Needs you", kind: "needs-you" };
  if (notice.state === "signed") return { label: "In progress", kind: "progress" };
  if (notice.youRequested) return { label: "Waiting", kind: "waiting" };
  return { label: "Requested", kind: "waiting" };
}

function summaryFor(notice: EsignNotice): string {
  const signed = actorName(notice, "signed");
  const rejected = actorName(notice, "rejected");
  const canceled = actorName(notice, "canceled");
  const requester = actorName(notice, "requester");
  const left = waitingCount(notice);
  if (notice.state === "ready") return "A signed copy is attached.";
  if (notice.state === "rejected") return rejected ? `${rejected} rejected this request.` : "A signer rejected this request.";
  if (notice.state === "canceled") {
    if (notice.youRequested && !canceled) return "You canceled this request.";
    return canceled ? `${canceled} canceled this request.` : "This request was canceled.";
  }
  if (notice.state === "completed") return signed ? `${signed} signed. This request is complete.` : "This request is complete.";
  if (notice.state === "signed") {
    const who = signed ? `${signed} signed.` : "A signer finished.";
    if (notice.needsYou) return `${who} Your signature is still needed.`;
    if (left > 0) return `${who} ${left === 1 ? "1 person still needs" : `${left} people still need`} to sign.`;
    return who;
  }
  if (notice.state === "reminder") return requester ? `${requester} still needs your signature.` : "Your signature is still needed.";
  if (notice.youRequested && notice.needsYou) return "You sent this request. Your signature is still needed.";
  if (notice.needsYou) return requester ? `${requester} asked you to sign.` : "Someone asked you to sign.";
  if (notice.youRequested) {
    const n = left || notice.signerCount || 0;
    if (n === 1) return "You asked 1 person to sign.";
    if (n > 1) return `You asked ${n} people to sign.`;
    return "You asked for signatures.";
  }
  return "A signature was requested.";
}

function attr(attrs: string, name: string): string | undefined {
  const match = attrs.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i"));
  return match ? decodeAttr(match[1]) : undefined;
}

function decodeAttr(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function fileIdFrom(url: string | undefined): string | undefined {
  if (!url) return undefined;
  return url.match(/drive\.google\.com\/file\/d\/([^/?#]+)/i)?.[1];
}

export type EsignThreadMessage = {
  id: string;
  sentAt: string;
  from?: string;
  fromName?: string;
  body?: string;
  htmlBody?: string;
  rawHtmlBody?: string;
  /** Snippet only. The rollup waits for the full body. */
  isPartial?: boolean;
};

export type EsignThreadView = {
  /** An earlier update of the same file. The thread shows the latest card only. */
  hide: boolean;
  notice: EsignNotice | null;
  /** Other messages in this file's run. Their files belong on the visible card. */
  siblingIds: string[];
};

/**
 * One card per file. Later mail (someone signed, everyone finished, the PDF)
 * replaces the earlier card and stamps requested and signed times.
 */
export function esignInThread(
  message: EsignThreadMessage,
  thread: readonly EsignThreadMessage[],
  subject?: string,
): EsignThreadView {
  const notice = noticeFor(message, subject);
  if (!notice) return { hide: false, notice: null, siblingIds: [] };
  const events: { message: EsignThreadMessage; notice: EsignNotice; index: number }[] = [];
  thread.forEach((item, index) => {
    const parsed = item.id === message.id ? notice : noticeFor(item, subject);
    if (parsed && sameFile(parsed, notice)) events.push({ message: item, notice: parsed, index });
  });
  if (!events.some((event) => event.message.id === message.id)) events.push({ message, notice, index: thread.length });
  events.sort((a, b) => a.message.sentAt.localeCompare(b.message.sentAt) || a.index - b.index);
  const latest = events[events.length - 1];
  if (!latest || latest.message.id !== message.id) return { hide: true, notice: null, siblingIds: [] };
  return {
    hide: false,
    notice: mergeFile(events.map((event) => ({ notice: event.notice, sentAt: event.message.sentAt }))),
    siblingIds: events.filter((event) => event.message.id !== message.id).map((event) => event.message.id),
  };
}

function noticeFor(message: EsignThreadMessage, subject?: string): EsignNotice | null {
  return parseEsignNotice({
    from: message.from,
    fromName: message.fromName,
    subject,
    body: message.body,
    html: message.rawHtmlBody || message.htmlBody,
  });
}

function sameFile(a: EsignNotice, b: EsignNotice): boolean {
  if (a.fileId && b.fileId) return a.fileId === b.fileId;
  return Boolean(a.title && b.title && a.title.toLowerCase() === b.title.toLowerCase());
}

function mergeFile(events: { notice: EsignNotice; sentAt: string }[]): EsignNotice {
  const ordered = [...events].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  const latest = ordered[ordered.length - 1]?.notice;
  if (!latest) {
    throw new Error("mergeFile requires a notice");
  }
  const requestAt = ordered.find((event) => event.notice.state === "request")?.sentAt
    ?? ordered.find((event) => event.notice.state === "reminder")?.sentAt;
  const people = new Map<string, EsignPerson>();
  for (const event of ordered) {
    for (const person of event.notice.people) {
      if (person.role === "requester") continue;
      const key = personKey(person);
      const prev = people.get(key);
      if (!prev) {
        people.set(key, {
          ...person,
          requestedAt: requestAt,
          signedAt: person.role === "signed" ? event.sentAt : undefined,
          closedAt: person.role === "rejected" || person.role === "canceled" ? event.sentAt : undefined,
        });
        continue;
      }
      const role = preferRole(prev.role, person.role);
      people.set(key, {
        ...prev,
        name: preferName(prev.name, person.name),
        email: prev.email || person.email,
        photo: prev.photo || person.photo,
        role,
        requestedAt: prev.requestedAt || requestAt,
        signedAt: prev.signedAt || (role === "signed" && prev.role !== "signed" ? event.sentAt : undefined),
        closedAt: prev.closedAt || (role === "rejected" || role === "canceled" ? event.sentAt : undefined),
      });
    }
  }
  const note = ordered.find((event) => event.notice.note)?.notice.note;
  const driveLine = [...ordered].reverse().find((event) => event.notice.driveLine)?.notice.driveLine;
  const action = [...ordered].reverse().find((event) => event.notice.actionUrl);
  return {
    ...latest,
    people: [...people.values()],
    note: note ?? latest.note,
    driveLine: driveLine ?? latest.driveLine,
    actionLabel: action?.notice.actionLabel ?? latest.actionLabel,
    actionUrl: action?.notice.actionUrl ?? latest.actionUrl,
    fileId: latest.fileId || ordered.find((event) => event.notice.fileId)?.notice.fileId,
  };
}

function personKey(person: EsignPerson): string {
  return (person.email || person.name).toLowerCase();
}

function preferRole(prev: EsignRole, next: EsignRole): EsignRole {
  if (next === "rejected" || next === "canceled") return next;
  if (prev === "rejected" || prev === "canceled") return prev;
  const rank: Record<EsignRole, number> = { requester: 0, pending: 1, signed: 2, rejected: 3, canceled: 3 };
  return rank[next] >= rank[prev] ? next : prev;
}

function preferName(prev: string, next: string): string {
  const prevMail = prev.includes("@");
  const nextMail = next.includes("@");
  if (prevMail && !nextMail) return next;
  if (!prevMail && nextMail) return prev;
  return next.length > prev.length ? next : prev;
}
