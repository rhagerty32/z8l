/**
 * A small, dependency-free iCalendar (RFC 5545) reader for the one VEVENT an invite email carries.
 * It reads only what the invite card and row chip show. Nothing from the file is ever rendered as
 * HTML, and a join link is kept only when it is https on a known meeting host.
 */
import type { InviteMethod, InvitePartstat, InviteProvider, MessageInvite } from "./types.js";
import { parseUtcOffset, resolveTzid, wallTimeToUtc, type WallTime } from "./inviteTimezones.js";

/** Bigger files are not invites anyone reads; skip them rather than parse megabytes. */
export const MAX_ICS_BYTES = 256 * 1024;

type Prop = { name: string; params: Record<string, string>; value: string };
type Component = { type: string; props: Prop[]; children: Component[] };

/** RFC 5545 §3.1: a line starting with a space or tab continues the previous one. */
export function unfoldLines(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n").filter((line) => line.trim() !== "");
}

/** `NAME;P1=a;P2="b:c":value` -> name, params, value. Quoted params may hold `:` and `;`. */
export function parseContentLine(line: string): Prop | null {
  let i = 0;
  let inQuote = false;
  const segments: string[] = [];
  let current = "";
  for (; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    if (!inQuote && (ch === ";" || ch === ":")) {
      segments.push(current);
      current = "";
      if (ch === ":") break;
      continue;
    }
    current += ch;
  }
  if (i >= line.length) return null;
  const value = line.slice(i + 1);
  const name = (segments.shift() ?? "").trim().toUpperCase();
  if (!name) return null;
  const params: Record<string, string> = {};
  for (const seg of segments) {
    const eq = seg.indexOf("=");
    if (eq <= 0) continue;
    params[seg.slice(0, eq).trim().toUpperCase()] = seg.slice(eq + 1).trim().replace(/^"|"$/g, "");
  }
  return { name, params, value };
}

/** TEXT values escape `\n`, `\,`, `\;` and `\\`. */
export function unescapeText(value: string): string {
  return value.replace(/\\([nN,;\\])/g, (_m, ch: string) => (ch === "n" || ch === "N" ? "\n" : ch));
}

function parseComponents(lines: string[]): Component[] {
  const roots: Component[] = [];
  const stack: Component[] = [];
  for (const line of lines) {
    const prop = parseContentLine(line);
    if (!prop) continue;
    if (prop.name === "BEGIN") {
      const comp: Component = { type: prop.value.trim().toUpperCase(), props: [], children: [] };
      if (stack.length) stack[stack.length - 1].children.push(comp);
      else roots.push(comp);
      stack.push(comp);
      continue;
    }
    if (prop.name === "END") {
      const type = prop.value.trim().toUpperCase();
      while (stack.length) {
        const top = stack.pop()!;
        if (top.type === type) break;
      }
      continue;
    }
    if (stack.length) stack[stack.length - 1].props.push(prop);
  }
  return roots;
}

const first = (comp: Component, name: string): Prop | undefined => comp.props.find((p) => p.name === name);
const all = (comp: Component, name: string): Prop[] => comp.props.filter((p) => p.name === name);

/** Fixed offsets read from a VTIMEZONE, used only when the TZID is not a zone the runtime knows. */
function vtimezoneOffsets(calendar: Component, tzid: string): { standard: number | null; daylight: number | null } {
  const tz = calendar.children.find((c) => c.type === "VTIMEZONE" && (first(c, "TZID")?.value ?? "").trim() === tzid.trim());
  if (!tz) return { standard: null, daylight: null };
  const read = (type: string) => {
    const part = tz.children.find((c) => c.type === type);
    return part ? parseUtcOffset(first(part, "TZOFFSETTO")?.value) : null;
  };
  return { standard: read("STANDARD"), daylight: read("DAYLIGHT") };
}

export type IcsTime = { ms: number; allDay: boolean; tzid?: string };

/**
 * DTSTART-style value -> UTC ms. `...Z` is UTC, VALUE=DATE is an all-day UTC midnight, TZID uses
 * the IANA zone (Windows names mapped), and a floating time uses `floatingZone` (the user's zone).
 */
export function parseIcsTime(prop: Prop | undefined, calendar: Component | null, floatingZone?: string): IcsTime | null {
  if (!prop) return null;
  const value = prop.value.trim();
  const date = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (date || prop.params.VALUE === "DATE") {
    const d = date ?? /^(\d{4})(\d{2})(\d{2})/.exec(value);
    if (!d) return null;
    return { ms: Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3])), allDay: true };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(value);
  if (!m) return null;
  const wall: WallTime = {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    hour: Number(m[4]),
    minute: Number(m[5]),
    second: Number(m[6] ?? 0),
  };
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  if (m[7]) return { ms: asUtc, allDay: false };
  const rawTz = prop.params.TZID;
  if (rawTz) {
    const zone = resolveTzid(rawTz);
    if (zone) return { ms: wallTimeToUtc(wall, zone), allDay: false, tzid: zone };
    const offsets = calendar ? vtimezoneOffsets(calendar, rawTz) : { standard: null, daylight: null };
    const offset = offsets.standard ?? offsets.daylight;
    if (offset != null) return { ms: asUtc - offset, allDay: false };
  }
  if (floatingZone) return { ms: wallTimeToUtc(wall, floatingZone), allDay: false, tzid: floatingZone };
  return { ms: asUtc, allDay: false };
}

/** ISO 8601 duration (`PT45M`, `P1D`, `-PT15M`) -> ms. */
export function parseDuration(value: string | undefined): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec((value ?? "").trim());
  if (!m) return null;
  const ms = ((Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * 86_400 + Number(m[4] ?? 0) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0)) * 1000;
  return m[1] === "-" ? -ms : ms;
}

function mailto(value: string): string {
  return value.trim().replace(/^mailto:/i, "").trim().toLowerCase();
}

function partstat(raw: string | undefined): InvitePartstat | undefined {
  switch ((raw ?? "").trim().toUpperCase()) {
    case "ACCEPTED":
      return "accepted";
    case "DECLINED":
      return "declined";
    case "TENTATIVE":
      return "tentative";
    case "NEEDS-ACTION":
      return "needsAction";
    default:
      return undefined;
  }
}

function method(raw: string | undefined): InviteMethod {
  switch ((raw ?? "").trim().toUpperCase()) {
    case "REQUEST":
      return "request";
    case "CANCEL":
      return "cancel";
    case "REPLY":
      return "reply";
    case "PUBLISH":
      return "publish";
    case "COUNTER":
      return "counter";
    default:
      return "other";
  }
}

const JOIN_HOSTS: { provider: Exclude<InviteProvider, "inPerson" | "other">; test: (host: string) => boolean }[] = [
  { provider: "meet", test: (h) => h === "meet.google.com" },
  { provider: "zoom", test: (h) => h === "zoom.us" || h.endsWith(".zoom.us") || h === "zoomgov.com" || h.endsWith(".zoomgov.com") },
  { provider: "teams", test: (h) => h === "teams.microsoft.com" || h === "teams.live.com" || h === "teams.microsoft.us" },
  { provider: "webex", test: (h) => h === "webex.com" || h.endsWith(".webex.com") },
];

/** A join link z8l will open: https, no credentials in the URL, and a Meet/Zoom/Teams/Webex host. */
export function allowedJoinUrl(raw: string): { url: string; provider: Exclude<InviteProvider, "inPerson" | "other"> } | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const match = JOIN_HOSTS.find((entry) => entry.test(host));
  if (!match) return null;
  return { url: url.toString(), provider: match.provider };
}

const URL_IN_TEXT = /https:\/\/[^\s<>"'()\\]+/gi;

function findJoin(candidates: string[]): { url: string; provider: Exclude<InviteProvider, "inPerson" | "other"> } | null {
  for (const text of candidates) {
    for (const hit of text.match(URL_IN_TEXT) ?? []) {
      const ok = allowedJoinUrl(hit.replace(/[.,;>]+$/, ""));
      if (ok) return ok;
    }
  }
  return null;
}

function providerFromText(text: string): InviteProvider | null {
  if (/\bmicrosoft teams\b/i.test(text)) return "teams";
  if (/\bzoom\b/i.test(text)) return "zoom";
  if (/\bgoogle meet\b/i.test(text)) return "meet";
  if (/\bwebex\b/i.test(text)) return "webex";
  return null;
}

/** Pick the VEVENT to show: the master when present, else the one override the file is about. */
function pickEvent(events: Component[]): Component | null {
  if (events.length === 0) return null;
  return events.find((event) => !first(event, "RECURRENCE-ID")) ?? events[0];
}

export type ParseOptions = {
  /** The user's own addresses, lower-case, for their PARTSTAT. */
  selfEmails?: readonly string[];
  /** Zone for floating times. Defaults to the runtime's zone. */
  floatingZone?: string;
};

/**
 * The invite in one .ics text, or null when there is no usable VEVENT (no UID, no start, too big).
 */
export function parseIcs(text: string, options: ParseOptions = {}): MessageInvite | null {
  if (!text || text.length > MAX_ICS_BYTES || !/BEGIN:VCALENDAR/i.test(text)) return null;
  const roots = parseComponents(unfoldLines(text));
  const calendar = roots.find((root) => root.type === "VCALENDAR") ?? null;
  if (!calendar) return null;
  const event = pickEvent(calendar.children.filter((child) => child.type === "VEVENT"));
  if (!event) return null;
  const uid = (first(event, "UID")?.value ?? "").trim();
  const floating = options.floatingZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const start = parseIcsTime(first(event, "DTSTART"), calendar, floating);
  if (!uid || !start) return null;
  const endProp = parseIcsTime(first(event, "DTEND"), calendar, floating);
  const duration = parseDuration(first(event, "DURATION")?.value);
  const endMs = endProp?.ms ?? (duration != null ? start.ms + duration : start.allDay ? start.ms + 86_400_000 : start.ms);
  const self = new Set((options.selfEmails ?? []).map((email) => email.trim().toLowerCase()).filter(Boolean));
  const m = method(first(calendar, "METHOD")?.value);

  const summary = unescapeText(first(event, "SUMMARY")?.value ?? "").replace(/\s+/g, " ").trim();
  const location = unescapeText(first(event, "LOCATION")?.value ?? "").replace(/\s+/g, " ").trim();
  const description = unescapeText(first(event, "DESCRIPTION")?.value ?? "");
  const conference = [
    ...all(event, "X-GOOGLE-CONFERENCE"),
    ...all(event, "X-MICROSOFT-SKYPETEAMSMEETINGURL"),
    ...all(event, "X-MICROSOFT-ONLINEMEETINGEXTERNALLINK"),
    ...all(event, "CONFERENCE"),
    ...all(event, "URL"),
  ].map((prop) => prop.value);
  const join = findJoin([...conference, location, description]);
  const textProvider = providerFromText([conference.join(" "), location, description.slice(0, 4000)].join(" "));
  const provider: InviteProvider = join?.provider ?? textProvider ?? (location && !/^https?:/i.test(location) ? "inPerson" : "other");

  const organizerProp = first(event, "ORGANIZER");
  const attendees = all(event, "ATTENDEE").map((prop) => ({
    email: mailto(prop.value),
    name: (prop.params.CN ?? "").trim(),
    partstat: partstat(prop.params.PARTSTAT) ?? "needsAction",
    resource: /^(ROOM|RESOURCE)$/i.test(prop.params.CUTYPE ?? ""),
  }));
  const people = attendees.filter((a) => !a.resource && a.email);
  const guests = {
    total: people.length,
    yes: people.filter((a) => a.partstat === "accepted").length,
    no: people.filter((a) => a.partstat === "declined").length,
    maybe: people.filter((a) => a.partstat === "tentative").length,
    pending: people.filter((a) => a.partstat === "needsAction").length,
  };
  const me = people.find((a) => self.has(a.email));

  const invite: MessageInvite = {
    uid,
    sequence: Math.max(0, Number.parseInt(first(event, "SEQUENCE")?.value ?? "0", 10) || 0),
    method: m,
    title: summary || "(No title)",
    startMs: start.ms,
    endMs: Math.max(endMs, start.ms),
    provider,
  };
  const recurrence = first(event, "RECURRENCE-ID")?.value.trim();
  if (recurrence) invite.recurrenceId = recurrence;
  if (start.allDay) invite.allDay = true;
  if (start.tzid) invite.tzid = start.tzid;
  const rrule = first(event, "RRULE")?.value.trim();
  if (rrule) invite.rrule = rrule.slice(0, 300);
  if (join) invite.joinUrl = join.url;
  if (location) invite.location = location.slice(0, 200);
  if (organizerProp) {
    const email = mailto(organizerProp.value);
    if (email) invite.organizer = email;
    const cn = (organizerProp.params.CN ?? "").trim();
    if (cn && cn.toLowerCase() !== email) invite.organizerName = cn.slice(0, 120);
  }
  if (me) invite.selfPartstat = me.partstat;
  if (m === "reply") {
    const replier = people.find((a) => !self.has(a.email)) ?? people[0];
    if (replier) {
      invite.replyFrom = replier.name || replier.email;
      invite.replyPartstat = replier.partstat;
    }
  }
  const status = (first(event, "STATUS")?.value ?? "").trim().toUpperCase();
  if (status === "CONFIRMED") invite.status = "confirmed";
  else if (status === "TENTATIVE") invite.status = "tentative";
  else if (status === "CANCELLED") invite.status = "cancelled";
  const stamp = parseIcsTime(first(event, "DTSTAMP"), calendar, "Etc/UTC");
  if (stamp) invite.dtstampMs = stamp.ms;
  if (guests.total) invite.guests = guests;
  return invite;
}
