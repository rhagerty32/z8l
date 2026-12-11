/**
 * z8l Spaces: a calm home for one relationship, company or project. Everything here is local
 * metadata about mail the app already syncs. No CRM, no second account.
 */

export type SpaceThumb =
  /** Icon fetched from one of the Space's own domains. Falls back to the monogram when it fails. */
  | { kind: "domain"; domain: string }
  /** A letter on a swatch. `letter` defaults to the first letter of the name. */
  | { kind: "monogram"; letter?: string; color?: SpaceSwatch }
  /** An image the user picked, stored as a small data URL. */
  | { kind: "custom"; dataURL: string };

export type SpaceSwatch = "green" | "moss" | "purple" | "orange" | "red" | "blue" | "pink" | "gray";

export type SpaceKeywordRule =
  /** Thread carries this Gmail label (by name, case-insensitive). */
  | { kind: "label"; value: string }
  /** Subject contains this text. */
  | { kind: "subject"; value: string }
  /** Subject or preview contains this text. */
  | { kind: "keyword"; value: string };

export type SpaceRules = {
  /** Bare domains, lowercase, no `@` (`evolutionpgs.com`). Subdomains match too. */
  domains: string[];
  /** Full addresses, lowercase. */
  emails: string[];
  /**
   * Never part of the Space. A full address (`noreply@x.com`), a domain (`@x.com`) or a
   * local part on any domain (`noreply@`). Exclusions beat every include rule.
   */
  exclusions: string[];
  keywordRules: SpaceKeywordRule[];
};

export type SpacePin = { kind: "thread"; id: string } | { kind: "file"; id: string; name: string };

/** Where the two-stage build is. Stage 1 is the instant local pass; stage 2 is the quiet Gmail and Calendar history pass. */
export type SpaceBackfill = {
  status: "idle" | "local" | "history" | "done" | "paused";
  /** Rules the last finished history pass covered, so a later rule change only backfills what is new. */
  coveredKey: string[];
  /** Gmail query -> next page token. `""` means that query is finished. Survives a quit, so the pass resumes. */
  cursors: Record<string, string>;
  /** Threads Gmail returned across the history pass. */
  historyFound: number;
  /** Stage 1 duration in ms, shown as "Shown in 0.4 s". */
  localMs?: number;
  /** Threads the local pass found. */
  localFound?: number;
  startedAt?: number;
  finishedAt?: number;
  /** Calendar events matched during the last pass. */
  meetingsMatched?: number;
};

export type Space = {
  id: string;
  name: string;
  /** One line under the title. */
  description: string;
  thumb: SpaceThumb;
  rules: SpaceRules;
  /** Addresses hidden from "Also in threads". Does not change membership. */
  muted: string[];
  pins: SpacePin[];
  /**
   * Loops the user marked done, keyed by thread and the message they dismissed.
   * A newer message on that thread opens the loop again. Kept on this Mac.
   */
  closedLoops: { id: string; at: string }[];
  /** Private scratchpad. Syncs to your own Supabase row (RLS: only your account can read it). */
  note: string;
  noteEditedAt?: number;
  /** Keep this Space's attachments on disk instead of opening them from Gmail. Off by default. */
  offlineAttachments: boolean;
  createdAt: number;
  /** Last user edit. Sync keeps the newer edit; backfill progress does not count as an edit. */
  updatedAt: number;
  /** Tombstone: deleted on some Mac. Hidden everywhere, kept until every copy has synced it. */
  deletedAt?: number;
  /** Machine-local: never synced. */
  backfill: SpaceBackfill;
  /**
   * Collaborative Space link: this Space is (or mirrors) the shared Space `spaceId` on the server. Absent on
   * solo Spaces. A Space I joined is mirrored here as `shared:<spaceId>` and never syncs to my own rows.
   */
  shared?: SpaceShared;
  /** Collaborative Spaces: threads I added by hand (Add to Space). Exact threads only; exclusions still win. */
  manualThreads?: string[];
  /** Collaborative Spaces: threads kept out of this Space (excluded by any member). */
  excludedThreads?: string[];
};

export type SpaceShared = {
  spaceId: string;
  role: "owner" | "member";
  /** The owner's Google Workspace domain. */
  orgDomain: string;
};

/** A Google Calendar event, read-only, trimmed to what a Space shows. */
export type CalendarEvent = {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay?: boolean;
  /** Attendee and organizer addresses, lowercase. */
  attendees: string[];
  organizer?: string;
  meetLink?: string;
  location?: string;
  description?: string;
  status?: "confirmed" | "tentative" | "cancelled";
  /** iCalendar UID: the same event as an invite email's .ics (`Message.invite.uid`). */
  iCalUID?: string;
  /** The signed-in user's own answer on Google Calendar. */
  responseStatus?: "accepted" | "declined" | "tentative" | "needsAction";
};

export type CalendarAccess = {
  /** `calendar.readonly` or `calendar.events` is on the stored Google grant. */
  granted: boolean;
  /** `calendar.events` is granted too, so RSVP works. */
  rsvp?: boolean;
  /** The Timeline banner was dismissed. Settings › Account still offers the button. */
  dismissed: boolean;
  /** A grant is waiting on the browser. */
  pending: boolean;
  error: string | null;
};

export type SpaceTab = "overview" | "threads" | "timeline" | "files" | "people" | "configure";

export const SPACE_TABS: { id: SpaceTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "threads", label: "Threads" },
  { id: "timeline", label: "Timeline" },
  { id: "files", label: "Files" },
  { id: "people", label: "People" },
  { id: "configure", label: "Configure" },
];

export function emptyBackfill(): SpaceBackfill {
  return { status: "idle", coveredKey: [], cursors: {}, historyFound: 0 };
}

export function emptyRules(): SpaceRules {
  return { domains: [], emails: [], exclusions: [], keywordRules: [] };
}
