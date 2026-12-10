/**
 * Read-only Google Calendar for Spaces. Asked for with incremental consent on the one signed-in
 * Google account (`include_granted_scopes`), never at launch and never as a second account.
 */

export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

/** What z8l keeps from an event. Mirrors src/spaces/spaceTypes.ts CalendarEvent. */
export type CalendarEventRow = {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay?: boolean;
  attendees: string[];
  organizer?: string;
  meetLink?: string;
  location?: string;
  description?: string;
  status?: "confirmed" | "tentative" | "cancelled";
};

export type CalendarStatus = { granted: boolean };

export function calendarGranted(scopes: readonly string[] | null | undefined): boolean {
  return Boolean(scopes?.includes(CALENDAR_SCOPE));
}

/** How far a Space looks: a year back and two months ahead. */
export const CALENDAR_BACK_MS = 365 * 86_400_000;
export const CALENDAR_AHEAD_MS = 60 * 86_400_000;
export const CALENDAR_PAGE_SIZE = 250;
/** Hard stop so a huge calendar can never spin: 8 pages of 250. */
export const CALENDAR_MAX_PAGES = 8;

export function calendarEventsURL(args: { timeMin: string; timeMax: string; pageToken?: string }): string {
  const url = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
  url.searchParams.set("timeMin", args.timeMin);
  url.searchParams.set("timeMax", args.timeMax);
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("orderBy", "startTime");
  url.searchParams.set("maxResults", String(CALENDAR_PAGE_SIZE));
  url.searchParams.set(
    "fields",
    "nextPageToken,items(id,status,summary,description,location,hangoutLink,start,end,organizer(email),attendees(email,responseStatus))",
  );
  if (args.pageToken) url.searchParams.set("pageToken", args.pageToken);
  return url.toString();
}

type RawWhen = { dateTime?: string; date?: string };
type RawEvent = {
  id?: unknown;
  status?: unknown;
  summary?: unknown;
  description?: unknown;
  location?: unknown;
  hangoutLink?: unknown;
  start?: RawWhen;
  end?: RawWhen;
  organizer?: { email?: unknown };
  attendees?: { email?: unknown; responseStatus?: unknown }[];
};

const str = (value: unknown): string => (typeof value === "string" ? value : "");

function when(value: RawWhen | undefined): { iso: string; allDay: boolean } | null {
  if (!value) return null;
  if (value.dateTime && Number.isFinite(Date.parse(value.dateTime))) return { iso: new Date(value.dateTime).toISOString(), allDay: false };
  if (value.date && /^\d{4}-\d{2}-\d{2}$/.test(value.date)) {
    const [y, m, d] = value.date.split("-").map(Number);
    return { iso: new Date(y, m - 1, d).toISOString(), allDay: true };
  }
  return null;
}

/** Drop HTML from an event description and keep it short. */
export function plainDescription(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}

export function mapCalendarEvent(raw: unknown): CalendarEventRow | null {
  if (!raw || typeof raw !== "object") return null;
  const event = raw as RawEvent;
  const id = str(event.id);
  const start = when(event.start);
  const end = when(event.end);
  if (!id || !start) return null;
  const status = str(event.status);
  const attendees = [
    ...new Set(
      (Array.isArray(event.attendees) ? event.attendees : [])
        .filter((a) => str(a?.responseStatus) !== "declined")
        .map((a) => str(a?.email).trim().toLowerCase())
        .filter((e) => e.includes("@") && !e.endsWith("resource.calendar.google.com")),
    ),
  ];
  const row: CalendarEventRow = {
    id,
    title: str(event.summary).trim() || "(No title)",
    start: start.iso,
    end: end?.iso ?? start.iso,
    attendees,
  };
  if (start.allDay) row.allDay = true;
  const organizer = str(event.organizer?.email).trim().toLowerCase();
  if (organizer) row.organizer = organizer;
  const meet = str(event.hangoutLink);
  if (/^https:\/\/meet\.google\.com\//.test(meet)) row.meetLink = meet;
  const location = str(event.location).trim();
  if (location) row.location = location.slice(0, 120);
  const description = plainDescription(str(event.description));
  if (description) row.description = description;
  if (status === "confirmed" || status === "tentative" || status === "cancelled") row.status = status;
  return row;
}

export class CalendarScopeError extends Error {
  constructor() {
    super("Google Calendar access was removed. Grant it again in Settings › Account.");
    this.name = "CalendarScopeError";
  }
}

const SCOPE_REASONS = new Set(["insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT"]);

/** A 401, or a 403 that says the token lacks calendar.readonly. Other 403s (API disabled) are ordinary errors. */
export function calendarAuthFailure(status: number, body: string): CalendarScopeError | Error | null {
  if (status === 401) return new CalendarScopeError();
  if (status !== 403) return null;
  let reason = "";
  let message = "";
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown; status?: unknown; errors?: { reason?: unknown }[] } };
    message = typeof parsed.error?.message === "string" ? parsed.error.message : "";
    reason = typeof parsed.error?.errors?.[0]?.reason === "string" ? parsed.error.errors[0].reason : "";
    if (!reason && typeof parsed.error?.status === "string") reason = parsed.error.status;
  } catch {
    message = body.trim();
  }
  if (SCOPE_REASONS.has(reason) || /insufficient authentication scopes/i.test(message)) return new CalendarScopeError();
  return new Error(message || `Google Calendar returned ${status}`);
}

/** Every event in the window, a page at a time. A missing scope throws CalendarScopeError. */
export async function fetchCalendarEvents(
  token: string,
  window: { timeMin: string; timeMax: string },
  fetchImpl: typeof fetch = fetch,
): Promise<CalendarEventRow[]> {
  const out: CalendarEventRow[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < CALENDAR_MAX_PAGES; page += 1) {
    const response = await fetchImpl(calendarEventsURL({ ...window, pageToken }), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      const failure = calendarAuthFailure(response.status, await response.text());
      throw failure ?? new Error(`Google Calendar returned ${response.status}`);
    }
    const body = (await response.json()) as { items?: unknown[]; nextPageToken?: unknown };
    for (const item of body.items ?? []) {
      const row = mapCalendarEvent(item);
      if (row) out.push(row);
    }
    pageToken = typeof body.nextPageToken === "string" && body.nextPageToken ? body.nextPageToken : undefined;
    if (!pageToken) break;
  }
  return out;
}

export function calendarWindow(now: number): { timeMin: string; timeMax: string } {
  return { timeMin: new Date(now - CALENDAR_BACK_MS).toISOString(), timeMax: new Date(now + CALENDAR_AHEAD_MS).toISOString() };
}
