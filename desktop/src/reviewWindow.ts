import { useSyncExternalStore } from "react";

/** v2 suggestion stays off unless this flag is flipped. */
export const SUGGEST_REVIEW_FLAG = false;

const STORAGE_KEY = "z8l.reviewWindow";

export type ReviewDelay = 15 | 60 | 180 | "tomorrow_9am" | "until_approved";
export type DefaultDelay = 15 | 60 | 180 | "until_approved";

export type ReviewGroup = {
  id: string;
  accountId: string;
  name: string;
  memberEmails: string[];
  isDefault: boolean;
};

export type QuietHours = {
  enabled: boolean;
  /** 0 = Sunday … 6 = Saturday. These are the days sending is allowed. */
  days: number[];
  start: string;
  end: string;
};

export type ReviewSettings = {
  accountId: string;
  defaultDelay: DefaultDelay;
  notifyOnVotes: boolean;
  quietHours: QuietHours;
  timeZone: string;
  suggestReview: boolean;
};

export type ReviewEventType = "send_early_vote" | "concern" | "hold" | "release" | "edited" | "sent" | "cancelled" | "bounced";

export type ReviewEvent = {
  type: ReviewEventType;
  by: string;
  at: string;
  messageId?: string;
};

export type ReviewState = "pending_review" | "on_hold" | "approved_all" | "sending" | "sent" | "cancelled" | "failed";

export type ReviewedSend = {
  id: string;
  accountId: string;
  conversationId: string;
  scheduledMessageId: string;
  scheduleId?: string;
  draftId?: string;
  subject: string;
  reviewerEmails: string[];
  previewMessageIds: string[];
  previewThreadIds: string[];
  version: number;
  sendAt: string | null;
  delay: ReviewDelay;
  state: ReviewState;
  createdAt: string;
  events: ReviewEvent[];
  dismissedBanner?: boolean;
  concernLateNoticeAt?: string;
  error?: string;
  quietDeferred?: boolean;
  seenVoteCount?: number;
  /** Stable across retries of the same draft version. The worker dedupes on it. */
  idempotencyKey?: string;
};

export type ComposerReview = {
  enabled: boolean;
  groupId: string | null;
  extraEmails: string[];
  delay: ReviewDelay;
  quietAccepted: boolean;
};

export type ReviewerStatus = "Voted send early" | "Pending" | "Concern" | "Hold" | "Bounced";

type Persisted = {
  groups: ReviewGroup[];
  settings: ReviewSettings[];
  sends: ReviewedSend[];
  composer: Record<string, ComposerReview>;
};

export type ReviewSession = {
  editSendId: string | null;
  cancelSendId: string | null;
  editingSendId: string | null;
  notice: string | null;
};

let session: ReviewSession = { editSendId: null, cancelSendId: null, editingSendId: null, notice: null };
let sessionSnapshot: ReviewSession = session;

const listeners = new Set<() => void>();

function emit() {
  snapshot = null;
  sessionSnapshot = session;
  for (const listener of listeners) listener();
}

export function reviewSession(): ReviewSession {
  return session;
}

export function useReviewSession(): ReviewSession {
  return useSyncExternalStore(subscribe, () => sessionSnapshot, () => sessionSnapshot);
}

export function openReviewEditPrompt(sendId: string) {
  session = { ...session, editSendId: sendId };
  emit();
}

export function openReviewCancelPrompt(sendId: string) {
  session = { ...session, cancelSendId: sendId };
  emit();
}

export function closeReviewPrompts() {
  session = { ...session, editSendId: null, cancelSendId: null };
  emit();
}

export function beginReviewEdit(sendId: string) {
  session = { ...session, editingSendId: sendId, editSendId: null };
  emit();
}

export function finishReviewEdit() {
  session = { ...session, editingSendId: null, editSendId: null };
  emit();
}

export function setReviewNotice(notice: string | null) {
  session = { ...session, notice };
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let data: Persisted | null = null;
let snapshot: Persisted | null = null;

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function defaultQuietHours(): QuietHours {
  return { enabled: false, days: [1, 2, 3, 4, 5], start: "08:00", end: "18:00" };
}

export function defaultSettings(accountId: string, timeZone = browserZone()): ReviewSettings {
  return {
    accountId,
    defaultDelay: 60,
    notifyOnVotes: false,
    quietHours: defaultQuietHours(),
    timeZone,
    suggestReview: false,
  };
}

function emptyComposer(accountId: string): ComposerReview {
  const settings = settingsFor(accountId);
  const group = defaultGroup(accountId);
  return {
    enabled: false,
    groupId: group?.id ?? null,
    extraEmails: [],
    delay: settings.defaultDelay,
    quietAccepted: false,
  };
}

function load(): Persisted {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { groups: [], settings: [], sends: [], composer: {} };
    const parsed = JSON.parse(raw) as Partial<Persisted>;
    return {
      groups: Array.isArray(parsed.groups) ? parsed.groups : [],
      settings: Array.isArray(parsed.settings) ? parsed.settings : [],
      sends: Array.isArray(parsed.sends) ? parsed.sends : [],
      composer: parsed.composer && typeof parsed.composer === "object" ? parsed.composer : {},
    };
  } catch {
    return { groups: [], settings: [], sends: [], composer: {} };
  }
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store()));
  } catch {
    /* ignore */
  }
}

function store(): Persisted {
  if (!data) data = load();
  return data;
}

function getSnapshot(): Persisted {
  const current = store();
  if (!snapshot) snapshot = current;
  return snapshot;
}

export function useReviewWindow(): Persisted {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function settingsFor(accountId: string): ReviewSettings {
  return store().settings.find((item) => item.accountId === accountId) ?? defaultSettings(accountId);
}

export function groupsFor(accountId: string): ReviewGroup[] {
  return store().groups.filter((group) => group.accountId === accountId);
}

export function defaultGroup(accountId: string): ReviewGroup | null {
  const groups = groupsFor(accountId);
  return groups.find((group) => group.isDefault) ?? groups[0] ?? null;
}

export function patchReviewSettings(accountId: string, patch: Partial<ReviewSettings>) {
  const next = store();
  const current = settingsFor(accountId);
  const settings = next.settings.filter((item) => item.accountId !== accountId);
  settings.push({ ...current, ...patch, accountId });
  data = { ...next, settings };
  persist();
  emit();
}

export function saveReviewGroup(group: ReviewGroup) {
  const next = store();
  let groups = next.groups.filter((item) => item.id !== group.id);
  if (group.isDefault) {
    groups = groups.map((item) =>
      item.accountId === group.accountId ? { ...item, isDefault: false } : item,
    );
  }
  groups.push({
    ...group,
    name: group.name.trim() || "Reviewers",
    memberEmails: uniqueEmails(group.memberEmails),
  });
  data = { ...next, groups };
  persist();
  emit();
}

export function deleteReviewGroup(id: string) {
  const next = store();
  data = { ...next, groups: next.groups.filter((group) => group.id !== id) };
  persist();
  emit();
}

export function composerReview(key: string, accountId: string): ComposerReview {
  return store().composer[key] ?? emptyComposer(accountId);
}

export function setComposerReview(key: string, accountId: string, patch: Partial<ComposerReview>) {
  const next = store();
  const current = composerReview(key, accountId);
  data = { ...next, composer: { ...next.composer, [key]: { ...current, ...patch } } };
  persist();
  emit();
}

/** A group with people, or someone added under Also. An empty picker does not count. */
export function reviewReady(accountId: string, review: Pick<ComposerReview, "groupId" | "extraEmails">): boolean {
  const group = review.groupId
    ? groupsFor(accountId).find((item) => item.id === review.groupId) ?? null
    : null;
  return resolveReviewers(group, review.extraEmails).length > 0;
}

/** Field edits arm review only once a group or another reviewer is actually there. */
export function updateComposerReview(key: string, accountId: string, patch: Partial<ComposerReview>) {
  const current = composerReview(key, accountId);
  const next = { ...current, ...patch };
  const ready = reviewReady(accountId, next);
  const wasReady = reviewReady(accountId, current);
  let enabled = patch.enabled !== undefined ? patch.enabled : current.enabled;
  if (!ready) enabled = false;
  else if (patch.enabled === undefined && !wasReady) enabled = true;
  setComposerReview(key, accountId, { ...patch, enabled });
}

export function toggleComposerReview(key: string, accountId: string) {
  const current = composerReview(key, accountId);
  if (current.enabled) {
    setComposerReview(key, accountId, { enabled: false });
    return;
  }
  if (!reviewReady(accountId, current)) return;
  setComposerReview(key, accountId, { enabled: true });
}

export function listReviewedSends(): ReviewedSend[] {
  return store().sends;
}

export function reviewedSendForMessage(messageId: string): ReviewedSend | undefined {
  return store().sends.find((item) => item.scheduledMessageId === messageId);
}

export function reviewedSendForConversation(conversationId: string): ReviewedSend | undefined {
  return store().sends.find(
    (item) => item.conversationId === conversationId && item.state !== "cancelled" && item.state !== "sent",
  );
}

export function activeReviewedSends(): ReviewedSend[] {
  return store().sends.filter((item) => item.state === "pending_review" || item.state === "on_hold" || item.state === "approved_all" || item.state === "failed" || item.state === "sending");
}

export function upsertReviewedSend(send: ReviewedSend) {
  const next = store().sends.filter((item) => item.id !== send.id);
  next.push(send);
  data = { ...store(), sends: next };
  persist();
  emit();
}

export function patchReviewedSend(id: string, patch: Partial<ReviewedSend>) {
  const current = store().sends.find((item) => item.id === id);
  if (!current) return;
  upsertReviewedSend({ ...current, ...patch, id });
}

export function removeReviewedSend(id: string) {
  data = { ...store(), sends: store().sends.filter((item) => item.id !== id) };
  persist();
  emit();
}

/** One key per send id and version, so a retry cannot open a second schedule. */
export function reviewIdempotencyKey(sendId: string, version: number): string {
  const versionNumber = Number.isFinite(version) && version >= 1 ? Math.floor(version) : 1;
  return `${sendId}:v${versionNumber}`;
}

export const LAST_REVIEWER_NOTICE = "Removing the last reviewer turns this into a normal scheduled send.";

export function uniqueEmails(emails: string[]): string[] {
  const out: string[] = [];
  for (const email of emails) {
    const key = normalizeEmail(email);
    if (!key.includes("@") || out.includes(key)) continue;
    out.push(key);
  }
  return out;
}

export function resolveReviewers(group: ReviewGroup | null, extraEmails: string[]): string[] {
  return uniqueEmails([...(group?.memberEmails ?? []), ...extraEmails]);
}

export function overlappingReviewers(reviewers: string[], recipients: string[]): string[] {
  const target = new Set(recipients.map(normalizeEmail));
  return reviewers.filter((email) => target.has(normalizeEmail(email)));
}

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function zoneParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const bag: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour: Number(bag.hour),
    minute: Number(bag.minute),
    weekday: WEEKDAY_INDEX[bag.weekday] ?? 0,
    zoneName: bag.timeZoneName ?? "",
  };
}

function zoneOffsetMs(date: Date, timeZone: string): number {
  const parts = zoneParts(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return asUtc - Math.floor(date.getTime() / 60000) * 60000;
}

export function zonedDateTime(timeZone: string, year: number, month: number, day: number, hour: number, minute: number): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const once = new Date(guess - zoneOffsetMs(new Date(guess), timeZone));
  return new Date(guess - zoneOffsetMs(once, timeZone));
}

function minutesOfDay(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

export function withinSendingHours(date: Date, quiet: QuietHours, timeZone: string): boolean {
  if (!quiet.enabled) return true;
  const start = minutesOfDay(quiet.start);
  const end = minutesOfDay(quiet.end);
  if (start === null || end === null) return true;
  let parts: ReturnType<typeof zoneParts>;
  try {
    parts = zoneParts(date, timeZone);
  } catch {
    return true;
  }
  if (!quiet.days.includes(parts.weekday)) return false;
  const minute = parts.hour * 60 + parts.minute;
  if (end > start) return minute >= start && minute < end;
  return minute >= start || minute < end;
}

export function nextAllowedSend(from: Date, quiet: QuietHours, timeZone: string): Date {
  if (withinSendingHours(from, quiet, timeZone)) return from;
  const start = minutesOfDay(quiet.start) ?? 8 * 60;
  for (let add = 0; add <= 8; add += 1) {
    const probe = new Date(from.getTime() + add * 24 * 60 * 60 * 1000);
    let parts: ReturnType<typeof zoneParts>;
    try {
      parts = zoneParts(probe, timeZone);
    } catch {
      return from;
    }
    if (!quiet.days.includes(parts.weekday)) continue;
    const candidate = zonedDateTime(timeZone, parts.year, parts.month, parts.day, Math.floor(start / 60), start % 60);
    if (candidate.getTime() > from.getTime()) return candidate;
  }
  return new Date(from.getTime() + 24 * 60 * 60 * 1000);
}

export function computeSendAt(delay: ReviewDelay, now: Date, timeZone: string): Date | null {
  if (delay === "until_approved") return null;
  if (delay === "tomorrow_9am") {
    const parts = zoneParts(new Date(now.getTime() + 24 * 60 * 60 * 1000), timeZone);
    return zonedDateTime(timeZone, parts.year, parts.month, parts.day, 9, 0);
  }
  return new Date(now.getTime() + delay * 60 * 1000);
}

export function formatClock(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone,
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function quietMoveOffer(
  sendAt: Date | null,
  quiet: QuietHours,
  timeZone: string,
): { endsLabel: string; moveLabel: string; moveTo: Date } | null {
  if (!sendAt || !quiet.enabled || withinSendingHours(sendAt, quiet, timeZone)) return null;
  const moveTo = nextAllowedSend(sendAt, quiet, timeZone);
  return {
    endsLabel: formatClock(sendAt, timeZone),
    moveLabel: formatClock(moveTo, timeZone),
    moveTo,
  };
}

export function previewSubject(subject: string, version: number): string {
  const base = subject.trim() || "(no subject)";
  return version <= 1 ? `[Review] ${base}` : `[Review v${version}] ${base}`;
}

export function classifyReply(text: string): "hold" | "send_early" | "concern" | null {
  const stripped = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  let line = "";
  for (const part of stripped.split("\n")) {
    const trimmed = part.trim();
    if (trimmed) {
      line = trimmed;
      break;
    }
  }
  if (!line) return null;
  const normalized = line.toLowerCase().replace(/[.!]+$/g, "").trim();
  if (normalized === "hold") return "hold";
  if (normalized === "send" || normalized === "send early") return "send_early";
  return "concern";
}

export function isBounceSender(email: string): boolean {
  return /mailer-daemon|postmaster|mailerdaemon/i.test(email);
}

/**
 * Pull reviewer addresses a bounce notice names. Quoted message text is ignored
 * unless a delivery-status field points at that address.
 */
export function bouncedReviewers(body: string, reviewers: string[]): string[] {
  const known = new Set(reviewers.map(normalizeEmail));
  const found = new Set<string>();
  const patterns = [
    /(?:final-recipient|original-recipient):\s*rfc822;\s*<?([^>\s,;]+)>?/gi,
    /x-failed-recipients:\s*([^\n]+)/gi,
    /wasn['’]t delivered to\s+<?([^>\s,;]+)>?/gi,
    /delivery to\s+<?([^>\s,;]+)>?\s+failed/gi,
    /<([^>\s]+@[^>\s]+)>:\s*(?:host |recipient address rejected|user unknown)/gi,
  ];
  for (const pattern of patterns) {
    for (const match of body.matchAll(pattern)) {
      const chunk = match[1] ?? "";
      for (const part of chunk.split(/[\s,;]+/)) {
        const email = normalizeEmail(part.replace(/^<|>$/g, ""));
        if (known.has(email)) found.add(email);
      }
    }
  }
  return [...found];
}

function listLine(label: string, emails: string[]): string | null {
  if (emails.length === 0) return null;
  return `${label}: ${emails.join(", ")}`;
}

export function buildPreviewText(args: {
  sendAt: Date | null;
  timeZone: string;
  now: Date;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  attachments: { name: string; size: string }[];
  body: string;
  version: number;
  links?: { sendEarly?: string; hold?: string };
  concernMailto: string;
}): string {
  const when = args.sendAt
    ? `This email sends automatically at ${formatClock(args.sendAt, args.timeZone)} (${remainingLabel(args.sendAt.toISOString(), args.now.getTime())}).`
    : "This email sends when every reviewer votes send early, or when you send it.";
  const lines = [
    when,
    listLine("To", args.to),
    listLine("Cc", args.cc),
    listLine("Bcc", args.bcc),
    `Subject: ${args.subject.trim() || "(no subject)"}`,
  ].filter((line): line is string => Boolean(line));
  if (args.attachments.length) {
    lines.push("Attachments:");
    for (const file of args.attachments) lines.push(`- ${file.name} (${file.size})`);
  } else {
    lines.push("Attachments: none");
  }
  lines.push("");
  if (args.links?.sendEarly) lines.push(`Send early: ${args.links.sendEarly}`);
  if (args.links?.hold) lines.push(`Hold: ${args.links.hold}`);
  lines.push(`Reply with a concern: ${args.concernMailto}`);
  lines.push("");
  lines.push(args.version > 1 ? `Updated preview (v${args.version}).` : "");
  lines.push(args.body.trim());
  return lines.filter((line, index, all) => line !== "" || all[index - 1] !== "").join("\n");
}

export function concernMailto(sender: string, subject: string, version: number): string {
  const value = `mailto:${sender}?subject=${encodeURIComponent(`Re: ${previewSubject(subject, version)}`)}`;
  return value;
}

export function remainingLabel(sendAt: string | null, now: number): string {
  if (!sendAt) return "when approved";
  const delta = Date.parse(sendAt) - now;
  if (!Number.isFinite(delta)) return "soon";
  if (delta <= 0) return "any minute";
  const minutes = Math.max(1, Math.round(delta / 60000));
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return hours === 1 ? "in 1 hour" : `in ${hours} hours`;
  return `in ${Math.round(hours / 24)} days`;
}

export function voteCount(send: ReviewedSend): { votes: number; total: number } {
  const votes = new Set(
    send.events.filter((event) => event.type === "send_early_vote").map((event) => normalizeEmail(event.by)),
  );
  return { votes: votes.size, total: send.reviewerEmails.length };
}

export function reviewerViews(send: ReviewedSend): { email: string; status: ReviewerStatus }[] {
  return send.reviewerEmails.map((email) => {
    const key = normalizeEmail(email);
    const events = send.events.filter((event) => normalizeEmail(event.by) === key);
    if (events.some((event) => event.type === "hold") || (send.state === "on_hold" && events.some((event) => event.type === "hold"))) {
      return { email, status: "Hold" };
    }
    if (events.some((event) => event.type === "bounced")) return { email, status: "Bounced" };
    if (events.some((event) => event.type === "concern")) return { email, status: "Concern" };
    if (events.some((event) => event.type === "send_early_vote")) return { email, status: "Voted send early" };
    if (send.state === "on_hold" && events.length === 0 && send.events.some((event) => event.type === "hold" && normalizeEmail(event.by) === key)) {
      return { email, status: "Hold" };
    }
    return { email, status: "Pending" };
  });
}

export function bannerCopy(send: ReviewedSend, now: number, timeZone: string): { text: string; tone: "default" | "warn" | "hold" } {
  const title = send.subject.trim() || "(no subject)";
  const { votes, total } = voteCount(send);
  const concern = [...send.events].reverse().find((event) => event.type === "concern");
  if (send.state === "on_hold") {
    return { text: `On hold. ${title} will not send until you approve it.`, tone: "hold" };
  }
  if (send.state === "failed") {
    return { text: send.error || `${title} did not schedule. Retry when you’re back online.`, tone: "warn" };
  }
  const when = send.sendAt ? `Sends ${remainingLabel(send.sendAt, now)}` : "Waits until every reviewer votes send early";
  const around = send.sendAt ? `around ${formatClock(new Date(send.sendAt), timeZone)}` : "";
  if (concern) {
    const who = concern.by.split("@")[0] || concern.by;
    return {
      text: `${who} raised a concern. ${title} ${when.toLowerCase()}${around ? ` (${around})` : ""}.`,
      tone: "warn",
    };
  }
  const voteLine = total ? `${votes} of ${total} voted send early, no concerns.` : "No reviewers.";
  return {
    text: `${title} ${when.toLowerCase()}${around ? ` (${around})` : ""}. ${voteLine}`,
    tone: "default",
  };
}

export function scheduleLine(sendAt: Date | null, timeZone: string, now: Date): string {
  if (!sendAt) return "Sends when every reviewer votes send early, or when you send it.";
  return `Sends around ${formatClock(sendAt, timeZone)} (${remainingLabel(sendAt.toISOString(), now.getTime())}) unless someone holds it.`;
}

export function editPrefersRestart(send: ReviewedSend): boolean {
  return send.events.some((event) => event.type === "concern");
}

export function updatedNote(subject: string, version: number): string {
  return `Updated: ${previewSubject(subject, version)}\nThe send time is unchanged. This note replaces the earlier preview.`;
}

export function cancelledNote(
  subject: string,
  version: number,
  reason: "cancelled" | "replaced",
): { subject: string; text: string } {
  const title = previewSubject(subject, version);
  const subjectLine = `Cancelled: ${title}`;
  if (reason === "replaced") {
    return {
      subject: subjectLine,
      text: `${subjectLine}\nA newer preview replaces this one. Ignore the earlier review email.`,
    };
  }
  return {
    subject: subjectLine,
    text: `${subjectLine}\nThis send was cancelled and will not go out.`,
  };
}

export type MailMessage = { id: string; from: string; body: string; sentAt: string };

export function absorbPreviewReplies(args: {
  send: ReviewedSend;
  messages: MailMessage[];
  selfEmail: string;
  now: string;
}): { send: ReviewedSend; hold: boolean; votes: string[]; concern: boolean; lateConcern: boolean } {
  const self = normalizeEmail(args.selfEmail);
  const known = new Set(args.send.events.map((event) => event.messageId).filter(Boolean));
  const events = [...args.send.events];
  let hold = false;
  const votes: string[] = [];
  let concern = false;
  let lateConcern = false;
  const reviewers = new Set(args.send.reviewerEmails.map(normalizeEmail));
  for (const message of args.messages) {
    if (known.has(message.id)) continue;
    const from = normalizeEmail(message.from);
    if (!from || from === self) continue;
    const intent = classifyReply(message.body);
    if (isBounceSender(from)) {
      for (const email of bouncedReviewers(message.body, args.send.reviewerEmails)) {
        events.push({ type: "bounced", by: email, at: message.sentAt || args.now, messageId: message.id });
      }
      continue;
    }
    if (intent === "hold") {
      events.push({ type: "hold", by: from, at: message.sentAt || args.now, messageId: message.id });
      hold = true;
      continue;
    }
    if (intent === "send_early" && reviewers.has(from)) {
      events.push({ type: "send_early_vote", by: from, at: message.sentAt || args.now, messageId: message.id });
      votes.push(from);
      continue;
    }
    if (intent === "concern") {
      events.push({ type: "concern", by: from, at: message.sentAt || args.now, messageId: message.id });
      concern = true;
    }
  }
  let state = args.send.state;
  if (hold) state = "on_hold";
  const next: ReviewedSend = { ...args.send, events, state };
  if (concern && next.sendAt) {
    const left = Date.parse(next.sendAt) - Date.parse(args.now);
    if (left >= 0 && left <= 10 * 60 * 1000 && !next.concernLateNoticeAt) {
      next.concernLateNoticeAt = args.now;
      lateConcern = true;
    }
  }
  const counted = voteCount(next);
  if (!hold && counted.total > 0 && counted.votes >= counted.total && state === "pending_review") {
    next.state = "approved_all";
  }
  return { send: next, hold, votes, concern, lateConcern };
}

export function delayChoices(): { id: ReviewDelay; label: string }[] {
  return [
    { id: 15, label: "15 min" },
    { id: 60, label: "1 hr" },
    { id: 180, label: "3 hr" },
    { id: "tomorrow_9am", label: "Tomorrow 9am" },
    { id: "until_approved", label: "Until approved" },
  ];
}

export function defaultDelayChoices(): { id: DefaultDelay; label: string }[] {
  return [
    { id: 15, label: "15 min" },
    { id: 60, label: "1 hr" },
    { id: 180, label: "3 hr" },
    { id: "until_approved", label: "Until approved" },
  ];
}

/** Test hook. */
export function resetReviewWindowForTests() {
  data = { groups: [], settings: [], sends: [], composer: {} };
  session = { editSendId: null, cancelSendId: null, editingSendId: null, notice: null };
  snapshot = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  emit();
}
