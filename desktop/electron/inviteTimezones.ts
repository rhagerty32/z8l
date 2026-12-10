/**
 * Time zones for calendar invites. Google and Apple write IANA names (`America/Denver`); Outlook and
 * Teams write Windows names (`Mountain Standard Time`). Both resolve to IANA here, and wall-clock
 * times convert to UTC with the runtime's own tz database (Intl), so no tz library is bundled.
 */

/** Windows zone name -> IANA (CLDR windowsZones "001" territory). The common ones, not every alias. */
export const WINDOWS_TO_IANA: Readonly<Record<string, string>> = {
  "dateline standard time": "Etc/GMT+12",
  "utc-11": "Etc/GMT+11",
  "aleutian standard time": "America/Adak",
  "hawaiian standard time": "Pacific/Honolulu",
  "alaskan standard time": "America/Anchorage",
  "pacific standard time (mexico)": "America/Tijuana",
  "pacific standard time": "America/Los_Angeles",
  "us mountain standard time": "America/Phoenix",
  "mountain standard time (mexico)": "America/Mazatlan",
  "mountain standard time": "America/Denver",
  "central america standard time": "America/Guatemala",
  "central standard time": "America/Chicago",
  "central standard time (mexico)": "America/Mexico_City",
  "canada central standard time": "America/Regina",
  "sa pacific standard time": "America/Bogota",
  "eastern standard time (mexico)": "America/Cancun",
  "eastern standard time": "America/New_York",
  "us eastern standard time": "America/Indiana/Indianapolis",
  "venezuela standard time": "America/Caracas",
  "atlantic standard time": "America/Halifax",
  "sa western standard time": "America/La_Paz",
  "pacific sa standard time": "America/Santiago",
  "newfoundland standard time": "America/St_Johns",
  "e. south america standard time": "America/Sao_Paulo",
  "argentina standard time": "America/Argentina/Buenos_Aires",
  "sa eastern standard time": "America/Cayenne",
  "greenland standard time": "America/Godthab",
  "utc-02": "Etc/GMT+2",
  "azores standard time": "Atlantic/Azores",
  "cape verde standard time": "Atlantic/Cape_Verde",
  utc: "Etc/UTC",
  "coordinated universal time": "Etc/UTC",
  "gmt standard time": "Europe/London",
  "greenwich standard time": "Atlantic/Reykjavik",
  "w. europe standard time": "Europe/Berlin",
  "central europe standard time": "Europe/Budapest",
  "romance standard time": "Europe/Paris",
  "central european standard time": "Europe/Warsaw",
  "w. central africa standard time": "Africa/Lagos",
  "gtb standard time": "Europe/Bucharest",
  "e. europe standard time": "Europe/Chisinau",
  "egypt standard time": "Africa/Cairo",
  "south africa standard time": "Africa/Johannesburg",
  "fle standard time": "Europe/Kiev",
  "israel standard time": "Asia/Jerusalem",
  "jordan standard time": "Asia/Amman",
  "turkey standard time": "Europe/Istanbul",
  "arab standard time": "Asia/Riyadh",
  "russian standard time": "Europe/Moscow",
  "e. africa standard time": "Africa/Nairobi",
  "iran standard time": "Asia/Tehran",
  "arabian standard time": "Asia/Dubai",
  "afghanistan standard time": "Asia/Kabul",
  "pakistan standard time": "Asia/Karachi",
  "west asia standard time": "Asia/Tashkent",
  "india standard time": "Asia/Kolkata",
  "sri lanka standard time": "Asia/Colombo",
  "nepal standard time": "Asia/Kathmandu",
  "bangladesh standard time": "Asia/Dhaka",
  "myanmar standard time": "Asia/Yangon",
  "se asia standard time": "Asia/Bangkok",
  "china standard time": "Asia/Shanghai",
  "singapore standard time": "Asia/Singapore",
  "taipei standard time": "Asia/Taipei",
  "w. australia standard time": "Australia/Perth",
  "korea standard time": "Asia/Seoul",
  "tokyo standard time": "Asia/Tokyo",
  "cen. australia standard time": "Australia/Adelaide",
  "aus central standard time": "Australia/Darwin",
  "e. australia standard time": "Australia/Brisbane",
  "aus eastern standard time": "Australia/Sydney",
  "tasmania standard time": "Australia/Hobart",
  "west pacific standard time": "Pacific/Port_Moresby",
  "new zealand standard time": "Pacific/Auckland",
  "fiji standard time": "Pacific/Fiji",
  "tonga standard time": "Pacific/Tongatapu",
};

const validZones = new Map<string, boolean>();

function isIanaZone(name: string): boolean {
  const cached = validZones.get(name);
  if (cached !== undefined) return cached;
  let ok = false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    ok = true;
  } catch {
    ok = false;
  }
  validZones.set(name, ok);
  return ok;
}

/**
 * IANA name for a TZID as written in an .ics: quoted, `/mozilla.org/20050126_1/America/Denver`
 * prefixes, Windows names, and `(UTC-07:00) Mountain Time (US & Canada)` style labels. Null when
 * nothing matches, so the caller can fall back to the VTIMEZONE offsets in the file.
 */
export function resolveTzid(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let tz = raw.trim().replace(/^"+|"+$/g, "").trim();
  if (!tz) return null;
  const iana = /([A-Za-z]+(?:\/[A-Za-z0-9_+\-]+)+)$/.exec(tz.replace(/^\/[^/]*\/[^/]*\//, ""));
  if (iana && isIanaZone(iana[1])) return iana[1];
  if (isIanaZone(tz) && /\//.test(tz)) return tz;
  if (/^(utc|gmt|z|etc\/utc)$/i.test(tz)) return "Etc/UTC";
  const windows = WINDOWS_TO_IANA[tz.toLowerCase()];
  if (windows) return windows;
  // "(UTC-07:00) Mountain Time (US & Canada)" -> try "Mountain Standard Time".
  const label = /^\(utc[^)]*\)\s*(.+?)(?:\s*\(.*\))?$/i.exec(tz);
  if (label) {
    const guess = `${label[1].replace(/\s+time$/i, "").trim()} standard time`.toLowerCase();
    if (WINDOWS_TO_IANA[guess]) return WINDOWS_TO_IANA[guess];
  }
  return null;
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** Milliseconds `zone` is ahead of UTC at instant `utcMs` (negative west of Greenwich). */
export function zoneOffsetMs(utcMs: number, zone: string): number {
  let fmt = offsetFormatters.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    offsetFormatters.set(zone, fmt);
  }
  const parts: Record<string, number> = {};
  for (const part of fmt.formatToParts(new Date(utcMs))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour === 24 ? 0 : parts.hour, parts.minute, parts.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

export type WallTime = { year: number; month: number; day: number; hour: number; minute: number; second: number };

/** UTC instant of a wall-clock time in an IANA zone. A time skipped by a DST jump lands after the jump. */
export function wallTimeToUtc(wall: WallTime, zone: string): number {
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  const first = zoneOffsetMs(guess, zone);
  const utc = guess - first;
  const second = zoneOffsetMs(utc, zone);
  if (second === first) return utc;
  // The offset changed between the guess and the answer. Use the other offset only when it
  // round-trips; otherwise the wall time sits in a spring-forward gap (2:30 AM that never
  // happened), and the first answer is already the instant just after the jump.
  const alt = guess - second;
  return zoneOffsetMs(alt, zone) === second ? alt : utc;
}

/** "-0700" / "+0530" -> milliseconds. */
export function parseUtcOffset(raw: string | undefined): number | null {
  const m = /^([+-])(\d{2}):?(\d{2})(\d{2})?$/.exec((raw ?? "").trim());
  if (!m) return null;
  const ms = (Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4] ?? 0)) * 1000;
  return m[1] === "-" ? -ms : ms;
}
