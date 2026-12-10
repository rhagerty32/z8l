import { useEffect, useMemo } from "react";
import type { Message } from "../../types";
import { useAppPrefs } from "../../appPrefs";
import { useAppPick } from "../../store";
import type { Space } from "../../spaces/spaceTypes";
import { matchSpace, selfSet } from "../../spaces/spaceMatch";
import { splitRoster } from "../../spaces/spacePeople";
import { openLoops, withoutClosed } from "../../spaces/spaceLoops";
import { buildTimeline } from "../../spaces/spaceTimeline";
import { collectFiles } from "../../spaces/spaceFiles";
import { extractTopics } from "../../spaces/spaceTopics";
import { loadThreadMeta, selfAddresses, useSpaces } from "../../spaces/spacesStore";

const KEYS = ["conversations", "messages", "people", "gmailLabels", "account", "google"] as const;

/** Everything a Space screen shows, derived from the local mail cache. Nothing here hits the network. */
export function useSpaceData(space: Space | null) {
  const app = useAppPick(KEYS);
  const events = useSpaces((s) => s.events);
  const calendarOn = useSpaces((s) => s.calendar.granted || s.preview);
  // selfAddresses reads the store; recompute when the account changes.
  const self = useMemo(() => selfSet(selfAddresses()), [app.account, app.google]);
  const teamEmails = useAppPrefs().teamEmails;
  const team = useMemo(() => new Set(teamEmails.map((email) => email.toLowerCase())), [teamEmails]);
  const meta = useSpaces((s) => s.meta);
  // The mail store keeps full messages only for the open thread; Spaces reads header-only copies
  // of every thread from the local cache and lets the open thread's live copy win.
  const messages = useMemo(() => {
    const out: Record<string, Message[]> = { ...meta };
    for (const [id, list] of Object.entries(app.messages)) if (list.length) out[id] = list;
    return out;
  }, [meta, app.messages]);
  const rules = space?.rules;
  const muted = space?.muted;
  const manualThreads = space?.manualThreads;
  const excludedThreads = space?.excludedThreads;
  const match = useMemo(() => {
    if (!rules) return null;
    return matchSpace(
      { rules, manualThreads, excludedThreads },
      {
        conversations: app.conversations,
        messages,
        people: app.people,
        gmailLabels: app.gmailLabels,
        self: [...self],
        events: calendarOn ? events : [],
      },
    );
  }, [rules, manualThreads, excludedThreads, app.conversations, messages, app.people, app.gmailLabels, self, events, calendarOn]);
  // Fetch headers for matched threads (and refetch when a thread gets a new message).
  useEffect(() => {
    if (match?.threads.length) void loadThreadMeta(match.threads);
  }, [match]);
  return useMemo(() => {
    if (!space || !match || !rules || !muted) return null;
    const now = Date.now();
    const roster = splitRoster({ rules, muted, threads: match.threads, messages, people: app.people, self });
    const loops = withoutClosed(openLoops({ threads: match.threads, messages: messages, people: app.people, self, team, now }), space.closedLoops ?? []);
    const timeline = buildTimeline({ threads: match.threads, messages: messages, people: app.people, meetings: match.meetings, self, now });
    const files = collectFiles({ threads: match.threads, messages: messages, people: app.people, self });
    const topics = extractTopics(match.threads, 6, [space.name]);
    return { match, roster, loops, timeline, files, topics, now, people: app.people, messages: messages, calendarOn };
  }, [space, match, rules, muted, messages, app.people, self, team, calendarOn]);
}

export type SpaceData = NonNullable<ReturnType<typeof useSpaceData>>;
