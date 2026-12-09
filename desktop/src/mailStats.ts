import {
  addCountedMessage,
  createStatsFacts,
  emptyHourCounts,
  type StatsFacts,
  type StatsHourCounts,
} from "../electron/statsFacts.ts";
import type { InboxTab, Mailbox, NameSource } from "./types.ts";

/** Which messages the page is showing. */
export type StatsLens = "all" | "received" | "sent";

export type StatsGrain = "day" | "week" | "month";

export type StatsDirection = { received: number; sent: number };

/** A message the rollup knows how to read. Extra fields on a real message are ignored. */
export type StatsMessage = {
  from: string;
  sentAt: string;
  recipientEmails?: string[];
  bccEmails?: string[];
  fromSelf?: boolean;
  isDraft?: boolean;
  reaction?: { emoji?: string };
};

export type StatsAccount = {
  email: string;
  selfEmails?: string[];
};

export type StatsConversation = {
  id: string;
  mailbox: Mailbox;
  /** Absent counts as Primary. Category tabs are left out of every stat. */
  inboxTab?: InboxTab | null;
};

/** Enough of a contact to decide whether the address table has a real name. */
export type StatsPerson = {
  name?: string;
  nameSource?: NameSource;
  nameLocked?: boolean;
  seenNames?: string[];
};

export type MailStatsSource = {
  account: StatsAccount | null;
  conversations: StatsConversation[];
  messages: Record<string, StatsMessage[]>;
  /** Defaults to the current time. Tests pin this. */
  now?: Date;
  /** IANA zone. Defaults to the host zone, then UTC if that zone is rejected. */
  timeZone?: string;
  /** When set, every chart is only this civil year. */
  year?: number;
};

/** One day in the year grid. Null is a future day in the current week. */
export type StatsCell = { date: string; received: number; sent: number } | null;

export type VolumeBucket = {
  key: string;
  label: string;
  received: number;
  sent: number;
};

export type YearCount = {
  year: number;
  received: number;
  sent: number;
  first: string;
  last: string;
};

export type AddressCount = { email: string; count: number };

export type MailRollup = {
  timeZone: string;
  /** Civil today in `timeZone`, YYYY-MM-DD. */
  today: string;
  oldest: string | null;
  newest: string | null;
  /** 53 Monday weeks through this week. Days after today are null. */
  grid: StatsCell[];
  /** One Monday-aligned grid per calendar year that has mail, newest first. */
  yearGrids: { year: number; grid: StatsCell[] }[];
  /** Jan 1–Dec 31, each day averaged across the years that include it. */
  averageGrid: StatsCell[];
  /** Last day included in the rolling windows and the bar charts. */
  through: string;
  /** Messages in the grid. */
  window: StatsDirection;
  /** Every counted message, including days older than the grid. */
  totals: StatsDirection;
  rolling: {
    today: StatsDirection;
    days7: StatsDirection;
    days30: StatsDirection;
    days365: StatsDirection;
  };
  years: YearCount[];
  volume: {
    days: VolumeBucket[];
    weeks: VolumeBucket[];
    months: VolumeBucket[];
  };
  hours: { received: number[]; sent: number[] };
  /** Per-address counts, highest first. Sums can exceed message totals: one send to three people counts three times. */
  receivedAddresses: AddressCount[];
  sentAddresses: AddressCount[];
  addressTotals: StatsDirection;
};

export type AddressRow = {
  email: string;
  /** Both company domains when this row is one person. The busiest address stays in `email`. */
  emails?: string[];
  /** A real name from the contact book. Absent when all we have is the address. */
  name?: string;
  received: number;
  sent: number;
  share?: number;
};

/** Same person after the .com domain was added beside .app. */
const COMPANY_DOMAINS = new Set(["spotparking.com", "spotparking.app"]);

export const TOP_ADDRESSES = 15;
export const ADDRESS_MATCH_LIMIT = 40;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const WEEKS = 53;

export function lensCount(row: StatsDirection, lens: StatsLens): number {
  if (lens === "received") return row.received;
  if (lens === "sent") return row.sent;
  return row.received + row.sent;
}

/** Color step for one day. Steps spread once the busiest day in view is over 40. */
export function heatLevel(count: number, peak: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (peak <= 40) {
    if (count <= 2) return 1;
    if (count <= 6) return 2;
    if (count <= 12) return 3;
    return 4;
  }
  if (count <= peak * 0.25) return 1;
  if (count <= peak * 0.5) return 2;
  if (count <= peak * 0.75) return 3;
  return 4;
}

export function heatLegend(peak: number): string {
  if (peak <= 40) return "1–2, 3–6, 7–12, 13+";
  const q1 = Math.max(1, Math.ceil(peak * 0.25));
  const q2 = Math.max(q1, Math.ceil(peak * 0.5));
  const q3 = Math.max(q2, Math.ceil(peak * 0.75));
  return `1–${q1}, ${q1 + 1}–${q2}, ${q2 + 1}–${q3}, ${q3 + 1}–${peak}`;
}

export function civilLabel(date: string, withYear = false): string {
  const [year, month, day] = date.split("-").map(Number);
  const name = MONTHS[(month ?? 1) - 1] ?? "";
  return withYear ? `${name} ${day}, ${year}` : `${name} ${day}`;
}

export function civilWeekday(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)).getUTCDay()] ?? "";
}

export function monthLabels(grid: StatsCell[]): (string | null)[] {
  const weeks = Math.floor(grid.length / 7);
  const labels: (string | null)[] = Array.from({ length: weeks }, () => null);
  let previous = "";
  let lastLabeled = -10;
  for (let week = 0; week < weeks; week++) {
    const monday = grid.slice(week * 7, week * 7 + 7).find((cell) => cell);
    if (!monday) continue;
    const month = monday.date.slice(0, 7);
    if (month === previous) continue;
    if (week - lastLabeled >= 2) {
      labels[week] = MONTHS[Number(month.slice(5)) - 1] ?? null;
      lastLabeled = week;
    }
    previous = month;
  }
  return labels;
}

export function bucketMean(buckets: VolumeBucket[], lens: StatsLens): number {
  if (buckets.length === 0) return 0;
  const total = buckets.reduce((sum, bucket) => sum + lensCount(bucket, lens), 0);
  return Math.round(total / buckets.length);
}

/**
 * Name to print beside an address. A local-part stand-in and a shared sender (a list, a
 * notification address) stay as the address alone.
 */
export function statsPersonName(email: string, person: StatsPerson | undefined): string | null {
  const name = person?.name?.trim() ?? "";
  if (!name || name.includes("@")) return null;
  if ((person?.seenNames?.length ?? 0) >= 2 && !person?.nameLocked) return null;
  if (person?.nameSource === "local" && !person.nameLocked) return null;
  const local = email.split("@")[0] ?? email;
  if (name.toLowerCase() === local.toLowerCase() || name.toLowerCase() === email.toLowerCase()) return null;
  return name;
}

export function addressRows(
  rollup: MailRollup,
  lens: StatsLens,
  query: string,
  names: Record<string, string | null | undefined> = {},
): { rows: AddressRow[]; other: AddressRow | null; truncated: boolean } {
  const needle = query.trim().toLowerCase();
  const received = new Map(rollup.receivedAddresses.map((row) => [row.email, row.count]));
  const sent = new Map(rollup.sentAddresses.map((row) => [row.email, row.count]));
  const built: AddressRow[] = [];
  const seen = new Set<string>();
  for (const row of rollup.receivedAddresses) seen.add(row.email);
  for (const row of rollup.sentAddresses) seen.add(row.email);
  for (const email of seen) {
    const receivedCount = received.get(email) ?? 0;
    const sentCount = sent.get(email) ?? 0;
    if (lens === "received" && receivedCount <= 0) continue;
    if (lens === "sent" && sentCount <= 0) continue;
    const name = names[email]?.trim() || undefined;
    built.push({ email, ...(name ? { name } : {}), received: receivedCount, sent: sentCount });
  }
  const rows = mergeCompanyAddresses(built).filter((row) => !needle || addressMatches(row, needle));
  rows.sort((a, b) => rankAddress(b, lens) - rankAddress(a, lens) || a.email.localeCompare(b.email));

  if (needle) {
    const limited = rows.slice(0, ADDRESS_MATCH_LIMIT);
    const pick = lens === "sent" ? sentPick : receivedPick;
    const total = lens === "sent" ? rollup.addressTotals.sent : rollup.addressTotals.received;
    return {
      rows: limited.map((row) => ({ ...row, share: total > 0 ? Math.round((pick(row) / total) * 100) : 0 })),
      other: null,
      truncated: rows.length > limited.length,
    };
  }

  const top = rows.slice(0, TOP_ADDRESSES);
  const shownReceived = top.reduce((sum, row) => sum + row.received, 0);
  const shownSent = top.reduce((sum, row) => sum + row.sent, 0);
  const otherReceived = rollup.addressTotals.received - shownReceived;
  const otherSent = rollup.addressTotals.sent - shownSent;
  const otherCount = lens === "received" ? otherReceived : lens === "sent" ? otherSent : otherReceived + otherSent;
  const other: AddressRow | null =
    otherCount > 0
      ? { email: "Other people", received: Math.max(0, otherReceived), sent: Math.max(0, otherSent) }
      : null;

  if (lens === "all") return { rows: top, other, truncated: false };

  const pick = lens === "sent" ? sentPick : receivedPick;
  const counts = top.map(pick);
  if (other) counts.push(pick(other));
  const shares = percentShares(counts);
  const shared = top.map((row, index) => ({ ...row, share: shares[index] ?? 0 }));
  if (other) other.share = shares[shares.length - 1] ?? 0;
  return { rows: shared, other, truncated: false };
}

export function rollupMail(source: MailStatsSource): MailRollup {
  const now = source.now ?? new Date();
  const facts = createStatsFacts(source.timeZone, now);
  const self = selfAddresses(source.account);
  const mailboxOf = new Map(source.conversations.map((conversation) => [conversation.id, conversation]));
  for (const [conversationID, list] of Object.entries(source.messages)) {
    const conversation = mailboxOf.get(conversationID);
    if (!conversation || !countsConversation(conversation)) continue;
    for (const message of list) {
      addCountedMessage(facts, {
        from: message.from,
        sentAt: message.sentAt,
        recipientEmails: message.recipientEmails,
        bccEmails: message.bccEmails,
        fromSelf: message.fromSelf,
        isDraft: message.isDraft,
        reactionEmoji: message.reaction?.emoji,
      }, self);
    }
  }
  return rollupFromFacts(facts, source.year);
}

/** Charts for every year, or for one civil year, without walking the messages again. */
export function rollupFromFacts(facts: StatsFacts, year?: number): MailRollup {
  const today = facts.today;
  const yearKey = year == null ? null : String(year);
  const days = new Map<string, StatsDirection>();
  for (const [date, row] of Object.entries(facts.days)) {
    if (yearKey != null && !date.startsWith(`${yearKey}-`)) continue;
    days.set(date, { received: row.received, sent: row.sent });
  }
  let oldest: string | null = null;
  let newest: string | null = null;
  const totals = emptyDirection();
  const years = new Map<number, YearCount>();
  for (const [date, row] of days) {
    totals.received += row.received;
    totals.sent += row.sent;
    if (!oldest || date < oldest) oldest = date;
    if (!newest || date > newest) newest = date;
    const itemYear = Number(date.slice(0, 4));
    const yearRow = years.get(itemYear) ?? { year: itemYear, received: 0, sent: 0, first: date, last: date };
    yearRow.received += row.received;
    yearRow.sent += row.sent;
    if (date < yearRow.first) yearRow.first = date;
    if (date > yearRow.last) yearRow.last = date;
    years.set(itemYear, yearRow);
  }
  const hours = hoursFor(facts, yearKey);
  const receivedAddresses = sortedCounts(addressesFor(facts.received, yearKey));
  const sentAddresses = sortedCounts(addressesFor(facts.sent, yearKey));

  const grid = buildGrid(days, today);
  const yearGrids = [...years.keys()]
    .sort((a, b) => b - a)
    .map((itemYear) => ({ year: itemYear, grid: buildYearGrid(days, itemYear, today) }));
  const averageGrid = averageYearGrid(yearGrids, oldest, newest, today);
  const yearEnd = yearKey != null ? `${yearKey}-12-31` : today;
  const through = yearEnd < today ? yearEnd : today;
  const window = sumCells(grid);

  return {
    timeZone: facts.timeZone,
    today,
    oldest,
    newest,
    grid,
    yearGrids,
    averageGrid,
    through,
    window,
    totals,
    rolling: {
      today: sumCivil(days, through, 1),
      days7: sumCivil(days, through, 7),
      days30: sumCivil(days, through, 30),
      days365: sumCivil(days, through, 365),
    },
    years: [...years.values()].sort((a, b) => b.year - a.year),
    volume: {
      days: dayBuckets(days, through),
      weeks: weekBuckets(days, through),
      months: monthBuckets(days, through),
    },
    hours,
    receivedAddresses,
    sentAddresses,
    addressTotals: {
      received: receivedAddresses.reduce((sum, row) => sum + row.count, 0),
      sent: sentAddresses.reduce((sum, row) => sum + row.count, 0),
    },
  };
}

/** Primary Inbox only. Category tabs, spam, trash, drafts, and archive stay out. */
function countsConversation(conversation: StatsConversation): boolean {
  if (conversation.mailbox !== "inbox") return false;
  return !conversation.inboxTab || conversation.inboxTab === "primary";
}

function addressMatches(row: AddressRow, needle: string): boolean {
  if (row.email.includes(needle)) return true;
  if (row.emails?.some((email) => email.includes(needle))) return true;
  return row.name?.toLowerCase().includes(needle) ?? false;
}

/** One row when the same name is on both company domains. A nameless address stays on its own. */
function mergeCompanyAddresses(rows: AddressRow[]): AddressRow[] {
  const groups = new Map<string, AddressRow[]>();
  const rest: AddressRow[] = [];
  for (const row of rows) {
    const domain = row.email.split("@")[1] ?? "";
    const name = row.name?.trim().toLowerCase();
    if (!name || !COMPANY_DOMAINS.has(domain)) {
      rest.push(row);
      continue;
    }
    const list = groups.get(name) ?? [];
    list.push(row);
    groups.set(name, list);
  }
  for (const list of groups.values()) {
    const domains = new Set(list.map((row) => row.email.split("@")[1]));
    if (domains.size < 2) {
      rest.push(...list);
      continue;
    }
    const ordered = [...list].sort(
      (a, b) => b.received + b.sent - (a.received + a.sent) || a.email.localeCompare(b.email),
    );
    const emails = ordered.map((row) => row.email);
    rest.push({
      email: emails[0] ?? "",
      emails,
      name: ordered[0]?.name,
      received: ordered.reduce((sum, row) => sum + row.received, 0),
      sent: ordered.reduce((sum, row) => sum + row.sent, 0),
    });
  }
  return rest;
}

function rankAddress(row: AddressRow, lens: StatsLens): number {
  return lensCount(row, lens);
}

function receivedPick(row: AddressRow): number {
  return row.received;
}

function sentPick(row: AddressRow): number {
  return row.sent;
}

function percentShares(counts: number[]): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total <= 0) return counts.map(() => 0);
  const floors = counts.map((count) => Math.floor((count / total) * 100));
  let left = 100 - floors.reduce((sum, count) => sum + count, 0);
  const order = counts
    .map((count, index) => ({ index, frac: (count / total) * 100 - (floors[index] ?? 0) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (let k = 0; k < order.length && left > 0; k++) {
    floors[order[k].index] += 1;
    left -= 1;
  }
  return floors;
}

function emptyDirection(): StatsDirection {
  return { received: 0, sent: 0 };
}

function selfAddresses(account: StatsAccount | null): Set<string> {
  const self = new Set<string>();
  if (!account) return self;
  const own = normalizeEmail(account.email);
  if (own) self.add(own);
  for (const email of account.selfEmails ?? []) {
    const normalized = normalizeEmail(email);
    if (normalized) self.add(normalized);
  }
  return self;
}

function hoursFor(facts: StatsFacts, yearKey: string | null): StatsHourCounts {
  const totals = emptyHourCounts();
  const keys = yearKey != null ? [yearKey] : Object.keys(facts.hours);
  for (const key of keys) {
    const row = facts.hours[key];
    if (!row) continue;
    for (let hour = 0; hour < 24; hour++) {
      totals.received[hour] = (totals.received[hour] ?? 0) + (row.received[hour] ?? 0);
      totals.sent[hour] = (totals.sent[hour] ?? 0) + (row.sent[hour] ?? 0);
    }
  }
  return totals;
}

function addressesFor(groups: Record<string, Record<string, number>>, yearKey: string | null): Map<string, number> {
  const map = new Map<string, number>();
  const keys = yearKey != null ? [yearKey] : Object.keys(groups);
  for (const key of keys) {
    const rows = groups[key];
    if (!rows) continue;
    for (const [email, count] of Object.entries(rows)) map.set(email, (map.get(email) ?? 0) + count);
  }
  return map;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function sortedCounts(map: Map<string, number>): AddressCount[] {
  return [...map.entries()]
    .map(([email, count]) => ({ email, count }))
    .sort((a, b) => b.count - a.count || a.email.localeCompare(b.email));
}

function addCivilDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days));
  return utcDate(utc);
}

function addMonths(yearMonth: string, delta: number): string {
  const [year, month] = yearMonth.split("-").map(Number);
  const utc = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1 + delta, 1));
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, "0")}`;
}

function utcDate(utc: Date): string {
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, "0")}-${String(utc.getUTCDate()).padStart(2, "0")}`;
}

function mondayOnOrBefore(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)).getUTCDay();
  const mondayIndex = (weekday + 6) % 7;
  return addCivilDays(date, -mondayIndex);
}

function sundayOnOrAfter(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)).getUTCDay();
  return addCivilDays(date, (7 - weekday) % 7);
}

/**
 * One square per calendar date, laid out as 2024 so February 29 has a cell.
 * The value is the mean across years whose stored mail includes that date.
 */
export function averageYearGrid(
  yearGrids: { year: number; grid: StatsCell[] }[],
  oldest: string | null,
  newest: string | null,
  today: string,
): StatsCell[] {
  const sums = new Map<string, { received: number; sent: number; count: number }>();
  for (const item of yearGrids) {
    for (const cell of item.grid) {
      if (!cell) continue;
      if (oldest && cell.date < oldest) continue;
      if (newest && cell.date > newest) continue;
      if (cell.date > today) continue;
      const key = cell.date.slice(5);
      const row = sums.get(key) ?? { received: 0, sent: 0, count: 0 };
      row.received += cell.received;
      row.sent += cell.sent;
      row.count += 1;
      sums.set(key, row);
    }
  }
  const shape = buildYearGrid(new Map(), 2024, "2024-12-31");
  return shape.map((cell) => {
    if (!cell) return null;
    const row = sums.get(cell.date.slice(5));
    if (!row || row.count === 0) return null;
    return {
      date: cell.date,
      received: Math.round((row.received / row.count) * 10) / 10,
      sent: Math.round((row.sent / row.count) * 10) / 10,
    };
  });
}

/** Monday through Sunday columns covering one civil year. Days outside that year, and days after today, are empty. */
function buildYearGrid(days: Map<string, StatsDirection>, year: number, today: string): StatsCell[] {
  const start = mondayOnOrBefore(`${year}-01-01`);
  const end = sundayOnOrAfter(`${year}-12-31`);
  const grid: StatsCell[] = [];
  for (let date = start; date <= end; date = addCivilDays(date, 1)) {
    if (date > today || !date.startsWith(`${year}-`)) {
      grid.push(null);
      continue;
    }
    const row = days.get(date) ?? emptyDirection();
    grid.push({ date, received: row.received, sent: row.sent });
  }
  return grid;
}

function buildGrid(days: Map<string, StatsDirection>, today: string): StatsCell[] {
  const start = addCivilDays(mondayOnOrBefore(today), -(WEEKS - 1) * 7);
  const grid: StatsCell[] = [];
  for (let index = 0; index < WEEKS * 7; index++) {
    const date = addCivilDays(start, index);
    if (date > today) {
      grid.push(null);
      continue;
    }
    const row = days.get(date) ?? emptyDirection();
    grid.push({ date, received: row.received, sent: row.sent });
  }
  return grid;
}

function sumCells(grid: StatsCell[]): StatsDirection {
  const total = emptyDirection();
  for (const cell of grid) {
    if (!cell) continue;
    total.received += cell.received;
    total.sent += cell.sent;
  }
  return total;
}

function sumCivil(days: Map<string, StatsDirection>, today: string, count: number): StatsDirection {
  const total = emptyDirection();
  for (let index = 0; index < count; index++) {
    const row = days.get(addCivilDays(today, -index));
    if (!row) continue;
    total.received += row.received;
    total.sent += row.sent;
  }
  return total;
}

function dayBuckets(days: Map<string, StatsDirection>, today: string): VolumeBucket[] {
  const buckets: VolumeBucket[] = [];
  for (let index = 13; index >= 0; index--) {
    const date = addCivilDays(today, -index);
    const row = days.get(date) ?? emptyDirection();
    buckets.push({ key: date, label: civilLabel(date), received: row.received, sent: row.sent });
  }
  return buckets;
}

function weekBuckets(days: Map<string, StatsDirection>, today: string): VolumeBucket[] {
  const monday = mondayOnOrBefore(today);
  const buckets: VolumeBucket[] = [];
  for (let index = 11; index >= 0; index--) {
    const start = addCivilDays(monday, -index * 7);
    const total = emptyDirection();
    for (let day = 0; day < 7; day++) {
      const date = addCivilDays(start, day);
      if (date > today) break;
      const row = days.get(date);
      if (!row) continue;
      total.received += row.received;
      total.sent += row.sent;
    }
    buckets.push({ key: start, label: civilLabel(start), ...total });
  }
  return buckets;
}

function monthBuckets(days: Map<string, StatsDirection>, today: string): VolumeBucket[] {
  const thisMonth = today.slice(0, 7);
  const buckets: VolumeBucket[] = [];
  for (let index = 11; index >= 0; index--) {
    const key = addMonths(thisMonth, -index);
    const total = emptyDirection();
    for (const [date, row] of days) {
      if (!date.startsWith(key) || date > today) continue;
      total.received += row.received;
      total.sent += row.sent;
    }
    const month = Number(key.slice(5));
    buckets.push({ key, label: MONTHS[month - 1] ?? key, ...total });
  }
  return buckets;
}
