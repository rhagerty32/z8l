/**
 * Words and times for invite chips and cards. Pure, so the row, the card, Spaces and the settings
 * preview all say the same thing, and tests can pin it.
 */
import type { ConversationInvite, InvitePartstat, InviteProvider, MessageInvite } from "../types";

export type CalendarAccessLevel = "none" | "read" | "events";

const PREFIX =
  /^(?:(?:re|fw|fwd)\s*:\s*)*(?:invitation|updated invitation|invitation updated|new event|updated event|event updated|canceled event|cancelled event|event canceled|event cancelled|canceled|cancelled|accepted|declined|tentatively accepted|tentative|appointment booked|appointment canceled)(?: with note)?\s*:\s*/i;
/** Google's trailer: ` @ Thu Dec 10, 2026 2pm - 2:45pm (MST) (ryan@x.com)`. */
const GOOGLE_WHEN = /\s+@\s+(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?[a-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}\b.*$/i;
const WEEKLY_WHEN = /\s+@\s+(?:weekly|daily|monthly|annually|every)\b.*$/i;

/** "Invitation: Board prep @ Mon Dec 14, 2026 9:30am - 10am (MST) (me@x)" -> "Board prep". */
export function cleanInviteTitle(subject: string): string {
  let title = subject.trim();
  for (let i = 0; i < 3 && PREFIX.test(title); i += 1) title = title.replace(PREFIX, "");
  title = title.replace(GOOGLE_WHEN, "").replace(WEEKLY_WHEN, "").trim();
  return title;
}

/** Title for a thread row with an invite: the .ics SUMMARY, else the cleaned subject. A rename wins. */
export function inviteRowTitle(conversation: { subject: string; localTitle: string | null; invite?: ConversationInvite }): string {
  const local = conversation.localTitle?.trim();
  if (local) return local;
  const fromIcs = conversation.invite?.title?.trim();
  if (fromIcs && fromIcs !== "(No title)") return fromIcs;
  return cleanInviteTitle(conversation.subject) || conversation.subject.trim();
}

export const PROVIDER_LABEL: Record<InviteProvider, string> = {
  meet: "Meet",
  zoom: "Zoom",
  teams: "Teams",
  webex: "Webex",
  inPerson: "In person",
  other: "Event",
};

export const PROVIDER_NAME: Record<InviteProvider, string> = {
  meet: "Google Meet",
  zoom: "Zoom",
  teams: "Microsoft Teams",
  webex: "Webex",
  inPerson: "In person",
  other: "Calendar",
};

export const JOIN_LABEL: Record<InviteProvider, string> = {
  meet: "Join Google Meet",
  zoom: "Join Zoom",
  teams: "Join Teams",
  webex: "Join Webex",
  inPerson: "Open in Maps",
  other: "Join",
};

const DAY = 86_400_000;

function startOfDay(ms: number, timeZone?: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date(ms));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"));
}

/** "2 PM", "2:30 PM". */
export function shortTime(ms: number, timeZone?: string): string {
  const d = new Date(ms);
  const opts: Intl.DateTimeFormatOptions = { hour: "numeric", timeZone };
  if (new Intl.DateTimeFormat("en-US", { minute: "numeric", timeZone }).format(d) !== "0") opts.minute = "2-digit";
  return new Intl.DateTimeFormat("en-US", opts).format(d);
}

/** "9:00 AM" (always with minutes, as the row mockups write it). */
function clock(ms: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(new Date(ms)).replace(/\u202f/g, " ");
}

/** "2:00–2:45 PM", "11:00 AM–12:00 PM". */
function clockRange(startMs: number, endMs: number, timeZone?: string): string {
  const a = clock(startMs, timeZone);
  const b = clock(endMs, timeZone);
  const [aT, aM] = a.split(" ");
  const [bT, bM] = b.split(" ");
  return aM === bM ? `${aT}–${bT} ${bM}` : `${a}–${b}`;
}

function dayLabel(ms: number, timeZone: string | undefined, weekday: boolean): string {
  return new Intl.DateTimeFormat("en-US", { weekday: weekday ? "short" : undefined, month: "short", day: "numeric", timeZone }).format(new Date(ms));
}

/** Row time: "Thu, Dec 10 · 2:00 PM"; all-day events say "All day". */
export function chipWhen(invite: Pick<ConversationInvite, "startMs" | "allDay">, _now?: number, timeZone?: string): string {
  if (invite.allDay) return `${dayLabel(invite.startMs, "UTC", true)} · All day`;
  return `${dayLabel(invite.startMs, timeZone, true)} · ${clock(invite.startMs, timeZone)}`;
}

/** Tight rows: "Thu 2 PM" within the coming week, else "Dec 18 2 PM"; all-day events drop the time. */
export function shortWhen(invite: Pick<ConversationInvite, "startMs" | "allDay">, now = Date.now(), timeZone?: string): string {
  const zone = invite.allDay ? "UTC" : timeZone;
  const delta = Math.round((startOfDay(invite.startMs, zone) - startOfDay(now, timeZone)) / DAY);
  const d = new Date(invite.startMs);
  const day =
    delta >= 0 && delta < 7
      ? new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: zone }).format(d)
      : new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: zone }).format(d);
  return invite.allDay ? day : `${day} ${shortTime(invite.startMs, timeZone)}`.replace(/\u202f/g, " ");
}

/**
 * Row time split for rendering. Compact rows show the start ("Thu, Dec 10 · 2:00 PM"); wide rows the
 * range. When an update moved the event, `old` is the struck-through earlier time and `lead` drops
 * the weekday in compact rows ("Dec 14 · 9:00 → 11:00 AM").
 */
export function rowWhen(
  invite: Pick<ConversationInvite, "startMs" | "endMs" | "allDay" | "state" | "prevStartMs">,
  wide: boolean,
  timeZone?: string,
): { lead: string; old?: string; time: string } {
  if (invite.allDay) return { lead: `${dayLabel(invite.startMs, "UTC", true)} · `, time: "All day" };
  const time = wide ? clockRange(invite.startMs, invite.endMs, timeZone) : clock(invite.startMs, timeZone);
  const prev = invite.state === "updated" ? invite.prevStartMs : undefined;
  if (prev === undefined || prev === invite.startMs) return { lead: `${dayLabel(invite.startMs, timeZone, true)} · `, time };
  const sameDay = startOfDay(prev, timeZone) === startOfDay(invite.startMs, timeZone);
  let old: string;
  if (wide) old = clockRange(prev, prev + (invite.endMs - invite.startMs), timeZone);
  else {
    const o = clock(prev, timeZone);
    old = sameDay && o.split(" ")[1] === time.split(" ")[1] ? o.split(" ")[0] : o;
  }
  if (!sameDay) old = `${dayLabel(prev, timeZone, false)} ${old}`;
  return { lead: `${dayLabel(invite.startMs, timeZone, wide)} · `, old, time };
}

/** Card line: "Thu, Dec 10 · 2:00 – 2:45 PM" plus the short zone name ("MST"). */
export function cardWhen(invite: Pick<MessageInvite, "startMs" | "endMs" | "allDay">, timeZone?: string): { text: string; zone: string } {
  const start = new Date(invite.startMs);
  const end = new Date(invite.endMs);
  if (invite.allDay) {
    const fmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    const lastDay = new Date(Math.max(invite.startMs, invite.endMs - DAY));
    const text = lastDay.getTime() > invite.startMs ? `${fmt.format(start)} – ${fmt.format(lastDay)}` : fmt.format(start);
    return { text: `${text} · All day`, zone: "" };
  }
  const date = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone }).format(start);
  const hm = (d: Date) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(d);
  const a = hm(start);
  const b = hm(end);
  const [aT, aM] = a.split(" ");
  const [bT, bM] = b.split(" ");
  const sameDay = startOfDay(invite.startMs, timeZone) === startOfDay(invite.endMs, timeZone);
  const range = !sameDay
    ? `${a} – ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone }).format(end)} ${b}`
    : aM === bM
      ? `${aT} – ${bT} ${bM}`
      : `${a} – ${b}`;
  const zone =
    new Intl.DateTimeFormat("en-US", { timeZoneName: "short", timeZone }).formatToParts(start).find((p) => p.type === "timeZoneName")?.value ?? "";
  return { text: `${date} · ${range.replace(/\u202f/g, " ")}`, zone };
}

const WEEKDAY: Record<string, string> = { MO: "Mondays", TU: "Tuesdays", WE: "Wednesdays", TH: "Thursdays", FR: "Fridays", SA: "Saturdays", SU: "Sundays" };
const WEEKDAY_SHORT: Record<string, string> = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };

/** "FREQ=WEEKLY;BYDAY=TH" -> "Weekly on Thursdays". Null when there is no rule. */
export function rruleSummary(rrule: string | undefined): string | null {
  if (!rrule) return null;
  const parts = Object.fromEntries(
    rrule
      .replace(/^RRULE:/i, "")
      .split(";")
      .map((kv) => kv.split("=") as [string, string])
      .filter(([k, v]) => k && v)
      .map(([k, v]) => [k.toUpperCase(), v.toUpperCase()]),
  ) as Record<string, string>;
  const interval = Number(parts.INTERVAL ?? "1") || 1;
  const days = (parts.BYDAY ?? "")
    .split(",")
    .map((d) => d.replace(/^[+-]?\d+/, ""))
    .filter((d) => WEEKDAY[d]);
  switch (parts.FREQ) {
    case "DAILY":
      return interval === 1 ? "Daily" : `Every ${interval} days`;
    case "WEEKLY": {
      const weekdays = days.length === 5 && ["MO", "TU", "WE", "TH", "FR"].every((d) => days.includes(d));
      const on = weekdays ? "weekdays" : days.length === 1 ? WEEKDAY[days[0]] : days.map((d) => WEEKDAY_SHORT[d]).join(", ");
      const head = interval === 1 ? "Weekly" : `Every ${interval} weeks`;
      return on ? `${head} on ${on}` : head;
    }
    case "MONTHLY":
      return interval === 1 ? "Monthly" : `Every ${interval} months`;
    case "YEARLY":
      return interval === 1 ? "Yearly" : `Every ${interval} years`;
    default:
      return "Repeats";
  }
}

export type InvitePillKind = "rsvp" | "conflict" | "going" | "maybe" | "declined" | "updated" | "canceled" | "replied" | "none";
export type InvitePill = { kind: InvitePillKind; label: string };

function first(name: string | undefined): string {
  const clean = (name ?? "").trim();
  if (!clean) return "Someone";
  if (clean.includes("@")) return clean.split("@")[0];
  return clean.split(/\s+/)[0];
}

const REPLY_WORD: Record<InvitePartstat, string> = { accepted: "accepted", declined: "declined", tentative: "maybe", needsAction: "replied" };

/**
 * The pill on a row chip. "RSVP?" only shows when z8l can know the answer (Calendar connected), so a
 * row never asks for a reply the user already gave in Google Calendar. Without Calendar the chip is
 * neutral unless z8l itself knows (an RSVP sent from z8l, an update, a cancel).
 */
export function invitePill(face: ConversationInvite, access: CalendarAccessLevel, now: number, conflict = false): InvitePill {
  if (face.state === "canceled") return { kind: "canceled", label: "Canceled" };
  if (face.state === "reply") {
    const part = face.replyPartstat ?? "needsAction";
    const label = `${first(face.replyFrom)} ${REPLY_WORD[part]}`;
    if (part === "declined") return { kind: "declined", label };
    if (part === "tentative") return { kind: "maybe", label };
    return { kind: "replied", label };
  }
  const past = face.endMs < now;
  if (face.rsvp === "accepted") return { kind: "going", label: "Going" };
  if (face.rsvp === "tentative") return { kind: "maybe", label: "Maybe" };
  if (face.rsvp === "declined") return { kind: "declined", label: "Not going" };
  if (past) return { kind: "none", label: "" };
  // Known only once the invite's day was read from Calendar (the card fetches it). Same order as the card.
  if (conflict && access !== "none") return { kind: "conflict", label: "Conflict" };
  if (face.state === "updated") return { kind: "updated", label: "Updated" };
  if (access !== "none") return { kind: "rsvp", label: "RSVP?" };
  return { kind: "none", label: "" };
}

/** Accessible one-liner for a chip ("Google Meet invite, Thu 2 PM, RSVP needed"). */
export function chipLabel(face: ConversationInvite, pill: InvitePill, when: string): string {
  const parts = [`${PROVIDER_NAME[face.provider]} invite`];
  if (pill.kind !== "canceled") parts.push(when);
  if (pill.kind === "rsvp") parts.push("reply needed");
  else if (pill.label) parts.push(pill.label);
  return parts.join(", ");
}

/** Host shown under the title for a join link: "meet.google.com/kpd-xqrv-hne". */
export function joinDisplay(url: string): string {
  try {
    const u = new URL(url);
    const text = `${u.hostname.replace(/^www\./, "")}${u.pathname === "/" ? "" : u.pathname}`;
    return text.length > 48 ? `${text.slice(0, 47)}…` : text;
  } catch {
    return url;
  }
}

/** "evolutionpgs.com" from an organizer address. */
export function emailDomain(email: string | undefined): string {
  const at = (email ?? "").lastIndexOf("@");
  return at >= 0 ? (email ?? "").slice(at + 1).toLowerCase() : "";
}

/** Google Calendar's day page for the invite's date. Never a guessed event id. */
export function calendarDayUrl(startMs: number, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date(startMs));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `https://calendar.google.com/calendar/r/day/${get("year")}/${get("month")}/${get("day")}`;
}

export function mapsUrl(location: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`;
}

export type GridBlock = { id: string; title: string; startMs: number; endMs: number; self?: boolean; conflict?: boolean };
export type PlacedBlock = GridBlock & { column: number; columns: number };

/**
 * Lay out day-view blocks Google Calendar style: overlapping events sit side by side, each cluster
 * split into as many columns as it needs.
 */
export function placeBlocks(blocks: readonly GridBlock[]): PlacedBlock[] {
  const sorted = [...blocks].sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs);
  const out: PlacedBlock[] = [];
  let cluster: { block: GridBlock; column: number }[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    const columns = Math.max(1, ...cluster.map((c) => c.column + 1));
    for (const c of cluster) out.push({ ...c.block, column: c.column, columns });
    cluster = [];
  };
  for (const block of sorted) {
    if (cluster.length && block.startMs >= clusterEnd) {
      flush();
      clusterEnd = -Infinity;
    }
    const taken = new Set(cluster.filter((c) => c.block.endMs > block.startMs).map((c) => c.column));
    let column = 0;
    while (taken.has(column)) column += 1;
    cluster.push({ block, column });
    clusterEnd = Math.max(clusterEnd, block.endMs);
  }
  if (cluster.length) flush();
  return out;
}

/** The free gap around the invite, for "No conflicts · free 9:30 – 11:00 AM". */
export function freeAround(
  blocks: readonly GridBlock[],
  invite: { startMs: number; endMs: number },
  window: { windowStartMs: number; windowEndMs: number },
): { startMs: number; endMs: number } {
  let startMs = window.windowStartMs;
  let endMs = window.windowEndMs;
  for (const block of blocks) {
    if (block.self) continue;
    if (block.endMs <= invite.startMs) startMs = Math.max(startMs, block.endMs);
    if (block.startMs >= invite.endMs) endMs = Math.min(endMs, block.startMs);
  }
  return { startMs, endMs };
}

/** "2:30 – 3:15 PM", "11:30 AM – 12:15 PM". */
export function timeRange(startMs: number, endMs: number, timeZone?: string): string {
  const hm = (ms: number) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(new Date(ms)).replace(/\u202f/g, " ");
  const a = hm(startMs);
  const b = hm(endMs);
  const [aT, aM] = a.split(" ");
  const [bT, bM] = b.split(" ");
  return aM === bM ? `${aT} – ${bT} ${bM}` : `${a} – ${b}`;
}

/** Compact block label time: "2:00–2:45 PM". */
export function blockTime(startMs: number, endMs: number, timeZone?: string): string {
  return timeRange(startMs, endMs, timeZone).replace(" – ", "–");
}

/** "12 PM" hour label for the day grid. */
export function hourLabel(ms: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", timeZone }).format(new Date(ms)).replace(/\u202f/g, " ");
}

/** "Your Thursday". */
export function dayHeading(ms: number, timeZone?: string): string {
  return `Your ${new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone }).format(new Date(ms))}`;
}

/** Initials for the organizer avatar. */
export function initials(name: string): string {
  const words = name.replace(/@.*$/, "").split(/[\s._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase() || "?";
}
