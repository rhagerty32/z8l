/**
 * Smart classification for HubSpot activity (#140).
 *
 * HubSpot hands back notes / calls / meetings / tasks with a title and a
 * plain-text body, and the interesting facts are buried in that body: a
 * Teams meeting is a wall of dashed separators, a join URL, a meeting ID
 * and a passcode; a recurring weekly check-in arrives as six near-identical
 * rows; a prep note hides its subject after "Prep:". This module reads
 * those facts back out — provider, join link, meeting ID/passcode, note
 * flavour, call direction/status — strips the conferencing boilerplate
 * from the body, and folds recurring meetings and exact duplicates into
 * one row with occurrences. Pure, so tests can pin it.
 */
import type { HubSpotDetailActivity } from "./desktopApi";
import { markdownPlainText } from "./hubspotMarkdown";
import type { InviteProvider } from "./types";

export type ActivityKind = HubSpotDetailActivity["type"];

export type ClassifiedActivity = {
  kind: ActivityKind;
  /** Display title: meeting subject, note subject, call/task subject. */
  title: string;
  /** Small label: "Microsoft Teams", "Prep note", "Outbound call", … */
  badge: string;
  /** One-line preview for the collapsed row (never boilerplate). */
  preview: string;
  /** Body with conferencing boilerplate removed; "" when nothing remains. */
  cleanBody: string;
  provider: InviteProvider | null;
  providerName: string;
  joinUrl: string | null;
  meetingId: string | null;
  passcode: string | null;
  /** Outcome / status / direction chips, already humanised. */
  chips: string[];
  done: boolean;
};

const PROVIDERS: {
  provider: InviteProvider;
  name: string;
  hosts: RegExp;
  mention: RegExp;
}[] = [
  {
    provider: "teams",
    name: "Microsoft Teams",
    hosts: /^(teams\.microsoft\.(com|us)|teams\.live\.com)$/,
    mention: /\bmicrosoft teams\b|\bteams meeting\b/i,
  },
  {
    provider: "zoom",
    name: "Zoom",
    hosts: /(^|\.)zoom\.us$|(^|\.)zoomgov\.com$/,
    mention: /\bzoom\b/i,
  },
  {
    provider: "meet",
    name: "Google Meet",
    hosts: /^meet\.google\.com$/,
    mention: /\bgoogle meet\b/i,
  },
  {
    provider: "webex",
    name: "Webex",
    hosts: /(^|\.)webex\.com$/,
    mention: /\bwebex\b/i,
  },
  {
    provider: "other",
    name: "GoTo Meeting",
    hosts: /(^|\.)gotomeeting\.com$|(^|\.)goto\.com$/,
    mention: /\bgotomeeting\b|\bgoto meeting\b/i,
  },
  {
    provider: "other",
    name: "Amazon Chime",
    hosts: /(^|\.)chime\.aws$/,
    mention: /\bamazon chime\b/i,
  },
  {
    provider: "other",
    name: "RingCentral",
    hosts: /(^|\.)ringcentral\.com$/,
    mention: /\bringcentral\b/i,
  },
  {
    provider: "other",
    name: "Whereby",
    hosts: /(^|\.)whereby\.com$/,
    mention: /\bwhereby\b/i,
  },
];

const URL_IN_TEXT = /https:\/\/[^\s<>"'()\\]+/gi;

function findJoin(text: string): { url: string; provider: InviteProvider; name: string } | null {
  for (const hit of text.match(URL_IN_TEXT) ?? []) {
    const raw = hit.replace(/[.,;>]+$/, "");
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (url.username || url.password) continue;
    const match = PROVIDERS.find((entry) => entry.hosts.test(url.hostname.toLowerCase()));
    if (match) return { url: url.toString(), provider: match.provider, name: match.name };
  }
  return null;
}

/** Lines that are pure conferencing boilerplate, per provider dialect. */
const BOILERPLATE: RegExp[] = [
  /^[-=_*~]{3,}$/,
  /^microsoft teams meeting$/i,
  /^join( the meeting)?( now)?[:.]?$/i,
  /^join:\s*https?:\/\//i,
  /^join zoom meeting$/i,
  /^join with google meet$/i,
  /^join webex meeting$/i,
  /^meeting (id|number|url|link)\s*:/i,
  /^(passcode|password|pin)\s*:/i,
  /^need help\?/i,
  /^system reference/i,
  /^for organizers:/i,
  /^meeting options$/i,
  /^one tap mobile$/i,
  /^dial by your location$/i,
  /^find your local number:?$/i,
  /^or dial:?/i,
  /^join by phone$/i,
  /^join by video system/i,
  /^join using (sip|h\.323)/i,
  /^more phone numbers:?$/i,
  /^_{3,}$/,
  /^this (meeting|event) (has|was) (been )?(recorded|transcribed)/i,
];

function isBoilerplate(line: string, joinUrl: string | null): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (joinUrl && trimmed === joinUrl) return true;
  if (/^https?:\/\/\S+$/.test(trimmed) && findJoin(trimmed)) return true;
  return BOILERPLATE.some((pattern) => pattern.test(trimmed));
}

/** Body minus the join-instruction wall; real agenda/notes survive. */
export function cleanActivityBody(body: string, joinUrl: string | null): string {
  const kept = body
    .split("\n")
    // Blank lines survive: they are paragraph breaks in the Markdown body
    // the renderer formats. Only boilerplate content lines are dropped.
    .filter((line) => !line.trim() || !isBoilerplate(line, joinUrl))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return kept;
}

function humanise(raw: string): string {
  const spaced = raw.replace(/[_-]+/g, " ").trim();
  if (!spaced) return "";
  return spaced.charAt(0).toUpperCase() + spaced.slice(1).toLowerCase();
}

function firstLine(text: string): string {
  return text.split("\n").map((line) => line.trim()).find(Boolean) ?? "";
}

export function classifyActivity(activity: HubSpotDetailActivity): ClassifiedActivity {
  const body = activity.body ?? "";
  const join = findJoin(`${activity.location ?? ""}\n${body}`);
  const mention = join
    ? null
    : PROVIDERS.find((entry) => entry.mention.test(`${activity.title}\n${body.slice(0, 2000)}`));
  const provider = join?.provider ?? mention?.provider ?? null;
  const providerName = join?.name ?? mention?.name ?? "";
  const cleanBody = cleanActivityBody(body, join?.url ?? null);

  const meetingId =
    body.match(/meeting (?:id|number)\s*:\s*([\d][\d ]{5,}[\d])/i)?.[1]?.trim() ?? null;
  const passcode =
    body.match(/(?:passcode|password|pin)\s*:\s*([A-Za-z0-9]{4,})/i)?.[1] ?? null;

  const chips: string[] = [];
  let title = activity.title.trim();
  let badge = "";
  let done = false;

  if (activity.type === "meeting") {
    badge = providerName || (activity.location && !/^https?:/i.test(activity.location) ? "In person" : "Meeting");
    if (activity.outcome) chips.push(humanise(activity.outcome));
  } else if (activity.type === "note") {
    const prep = cleanBody.match(/^prep\s*:\s*(.+)$/im);
    const meetingNote = cleanBody.match(/^meeting\s*:\s*(.+)$/im);
    if (prep) {
      badge = "Prep note";
      title = markdownPlainText(prep[1]);
    } else if (meetingNote) {
      badge = "Meeting notes";
      title = markdownPlainText(meetingNote[1]);
    } else {
      badge = "Note";
      title = markdownPlainText(firstLine(cleanBody)) || "Note";
    }
  } else if (activity.type === "call") {
    const meta = `${activity.meta ?? ""} ${activity.title}`.replace(/_/g, " ");
    const direction = /outbound/i.test(meta) ? "Outbound" : /inbound/i.test(meta) ? "Inbound" : "";
    badge = direction ? `${direction} call` : "Call";
    const status = meta.match(/\b(completed|no answer|busy|left voicemail|left message|connected|ringing|canceled|cancelled)\b/i)?.[1];
    if (status) chips.push(humanise(status));
    const duration = meta.match(/\b(\d+)\s*min\b/i)?.[1];
    if (duration) chips.push(`${duration} min`);
    if (/^call\b/i.test(title)) title = badge;
  } else {
    const meta = `${activity.meta ?? ""} ${activity.title}`.replace(/_/g, " ");
    badge = /email/i.test(meta) ? "Email task" : /call/i.test(meta) ? "Call task" : "Task";
    const status = meta.match(/\b(completed|in progress|not started|waiting|deferred)\b/i)?.[1];
    if (status) {
      chips.push(humanise(status));
      done = /completed/i.test(status);
    }
    if (/^task\b/i.test(title)) title = markdownPlainText(firstLine(cleanBody)) || badge;
  }

  const preview = markdownPlainText(
    activity.type === "meeting"
      ? firstLine(cleanBody) ||
        [providerName, activity.location && !/^https?:/i.test(activity.location) ? activity.location : ""]
          .filter(Boolean)
          .join(" · ")
      : cleanBody
          .split("\n")
          .map((line) => line.trim())
          .find((line) => line && markdownPlainText(line) !== title && !line.endsWith(title)) ?? "",
  );

  return {
    kind: activity.type,
    title: title || badge,
    badge,
    preview,
    cleanBody,
    provider,
    providerName,
    joinUrl: join?.url ?? null,
    meetingId,
    passcode,
    chips,
    done,
  };
}

export type ActivityGroup = {
  key: string;
  /**
   * The occurrence the row renders from: the next upcoming one when the
   * series has a future, otherwise the most recent past one. (Picking the
   * newest overall put the furthest-out future meeting in the header.)
   */
  activity: HubSpotDetailActivity;
  classified: ClassifiedActivity;
  /**
   * Every occurrence: upcoming first, soonest first, then past, newest
   * first (length 1 when not folded). Exact duplicates are folded away.
   */
  occurrences: { activity: HubSpotDetailActivity; classified: ClassifiedActivity }[];
  /** True when folded because the same meeting recurs. */
  recurring: boolean;
  /** True when the representative occurrence is still in the future. */
  upcoming: boolean;
};

/** A meeting/task whose actual start is still ahead of us. */
export function isUpcomingActivity(activity: HubSpotDetailActivity, now = Date.now()): boolean {
  return activity.timestamp > now;
}

/**
 * "Today" / "Tomorrow" / "Yesterday" / "2d ago" / "Jan 6, 2027".
 * Future dates get their real calendar date — the shared relativeDayLabel
 * collapses everything ahead of today into "Today", which is how next
 * month's weekly check-ins all read as happening today.
 */
export function activityDayLabel(timestamp: number, now = Date.now()): string {
  if (!timestamp) return "";
  const date = new Date(timestamp);
  const today = new Date(now);
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(date) - startOf(today)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  if (days < 0 && days > -7) return `${-days}d ago`;
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    // Upcoming dates always carry the year ("Jan 6, 2027", like HubSpot);
    // past dates only when they are not this year's.
    ...(days > 0 || date.getFullYear() !== today.getFullYear() ? { year: "numeric" as const } : {}),
  });
}

function normalise(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Fold the timeline: recurring meetings (same title, same provider) become
 * one row with an occurrence list; exact duplicates of anything else fold
 * too. Groups with a future occurrence lead, soonest next occurrence
 * first; the rest follow, most recent first.
 */
export function groupActivities(
  activities: HubSpotDetailActivity[],
  now = Date.now(),
): ActivityGroup[] {
  const groups = new Map<string, ActivityGroup>();
  const seenOccurrences = new Set<string>();
  for (const activity of activities) {
    const classified = classifyActivity(activity);
    // A future occurrence cannot already be completed / a no-show; that
    // outcome is stale sync data, so it never renders as a chip.
    if (isUpcomingActivity(activity, now)) {
      classified.chips = classified.chips.filter((chip) => !/^(completed|no show)$/i.test(chip));
    }
    const key =
      activity.type === "meeting"
        ? `meeting:${normalise(classified.title)}:${classified.providerName}`
        : `${activity.type}:${normalise(classified.title)}:${normalise(classified.cleanBody).slice(0, 240)}`;
    // Exact duplicates (same start/end/title/body under two engagement
    // ids, e.g. a calendar sync writing the occurrence twice) are one
    // occurrence, not two identical rows.
    const occurrenceKey = [
      key,
      activity.timestamp,
      activity.endTimestamp ?? "",
      normalise(classified.cleanBody).slice(0, 240),
    ].join(":");
    if (seenOccurrences.has(occurrenceKey)) continue;
    seenOccurrences.add(occurrenceKey);
    const existing = groups.get(key);
    if (existing) {
      existing.occurrences.push({ activity, classified });
      existing.recurring = activity.type === "meeting";
    } else {
      groups.set(key, {
        key,
        activity,
        classified,
        occurrences: [{ activity, classified }],
        recurring: false,
        upcoming: false,
      });
    }
  }
  for (const group of groups.values()) {
    const upcoming = group.occurrences
      .filter((o) => isUpcomingActivity(o.activity, now))
      .sort((a, b) => a.activity.timestamp - b.activity.timestamp);
    const past = group.occurrences
      .filter((o) => !isUpcomingActivity(o.activity, now))
      .sort((a, b) => b.activity.timestamp - a.activity.timestamp);
    group.occurrences = [...upcoming, ...past];
    const representative = upcoming[0] ?? past[0];
    group.activity = representative.activity;
    group.classified = representative.classified;
    group.upcoming = upcoming.length > 0;
  }
  return [...groups.values()].sort((a, b) => {
    if (a.upcoming !== b.upcoming) return a.upcoming ? -1 : 1;
    // Upcoming groups: soonest next occurrence first. Past: newest first.
    return a.upcoming
      ? a.activity.timestamp - b.activity.timestamp
      : b.activity.timestamp - a.activity.timestamp;
  });
}
