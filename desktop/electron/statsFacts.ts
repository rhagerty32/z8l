/**
 * One pass over message headers. Days and hours are civil time in `timeZone`,
 * so the hour chart matches the clock on this Mac, including the New Year
 * and a daylight-saving change. The window receives this, not the messages.
 */

export type StatsDirection = { received: number; sent: number };

export type StatsHourCounts = { received: number[]; sent: number[] };

export type StatsFacts = {
  timeZone: string;
  today: string;
  days: Record<string, StatsDirection>;
  /** Civil year → 24 hours. Index 0 is midnight in `timeZone`. */
  hours: Record<string, StatsHourCounts>;
  received: Record<string, Record<string, number>>;
  sent: Record<string, Record<string, number>>;
};

export type CountedMessage = {
  from: string;
  sentAt: string;
  recipientEmails?: string[];
  bccEmails?: string[];
  fromSelf?: boolean;
  isDraft?: boolean;
  reactionEmoji?: string;
};

const formatters = new Map<string, Intl.DateTimeFormat>();

export function resolveStatsZone(timeZone: string | undefined): string {
  const host = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zone = timeZone || host || "UTC";
  try {
    formatterFor(zone).format(0);
    return zone;
  } catch {
    return "UTC";
  }
}

export function createStatsFacts(timeZone: string | undefined, now: Date): StatsFacts {
  const zone = resolveStatsZone(timeZone);
  return {
    timeZone: zone,
    today: civilParts(now.toISOString(), zone)?.date ?? "1970-01-01",
    days: {},
    hours: {},
    received: {},
    sent: {},
  };
}

/** Count one message that already belongs in the Inbox stats. Drafts and reactions are skipped. */
export function addCountedMessage(facts: StatsFacts, message: CountedMessage, self: ReadonlySet<string>): void {
  if (message.isDraft || message.reactionEmoji) return;
  const when = civilParts(message.sentAt, facts.timeZone);
  if (!when) return;
  const year = when.date.slice(0, 4);
  const sent = isSent(message, self);
  const day = facts.days[when.date] ?? { received: 0, sent: 0 };
  if (sent) {
    day.sent += 1;
    addRecipients(message, self, bucket(facts.sent, year));
  } else {
    day.received += 1;
    const from = normalizeEmail(message.from);
    if (from.includes("@") && !self.has(from)) bump(bucket(facts.received, year), from);
  }
  facts.days[when.date] = day;
  const hours = hourBucket(facts, year);
  hours[sent ? "sent" : "received"][when.hour] += 1;
}

export function emptyHourCounts(): StatsHourCounts {
  return { received: Array.from({ length: 24 }, () => 0), sent: Array.from({ length: 24 }, () => 0) };
}

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    });
    formatters.set(timeZone, format);
  }
  return format;
}

function civilParts(iso: string, timeZone: string): { date: string; hour: number } | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return null;
  const parts = formatterFor(timeZone).formatToParts(instant);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  const year = value("year");
  const month = value("month");
  const day = value("day");
  let hour = Number(value("hour"));
  if (hour === 24) hour = 0;
  if (!year || !month || !day || !Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  return { date: `${year}-${month}-${day}`, hour };
}

function hourBucket(facts: StatsFacts, year: string): StatsHourCounts {
  const existing = facts.hours[year];
  if (existing) return existing;
  const created = emptyHourCounts();
  facts.hours[year] = created;
  return created;
}

function bucket(groups: Record<string, Record<string, number>>, year: string): Record<string, number> {
  const existing = groups[year];
  if (existing) return existing;
  const created: Record<string, number> = {};
  groups[year] = created;
  return created;
}

function isSent(message: CountedMessage, self: ReadonlySet<string>): boolean {
  if (message.fromSelf) return true;
  const from = normalizeEmail(message.from);
  return from.length > 0 && self.has(from);
}

function addRecipients(message: CountedMessage, self: ReadonlySet<string>, sentMap: Record<string, number>): void {
  const seen = new Set<string>();
  for (const raw of [...(message.recipientEmails ?? []), ...(message.bccEmails ?? [])]) {
    const email = normalizeEmail(raw);
    if (!email.includes("@") || self.has(email) || seen.has(email)) continue;
    seen.add(email);
    bump(sentMap, email);
  }
}

function bump(map: Record<string, number>, email: string): void {
  map[email] = (map[email] ?? 0) + 1;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
