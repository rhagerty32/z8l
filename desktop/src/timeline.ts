import type { Message, Person } from "./types";

export type ParticipantEvent = {
  id: string;
  personEmail: string;
  kind: "added";
};

export type AudienceKey = {
  emails: Set<string>;
};

export type BranchEntry = {
  message: Message;
  grouped: boolean;
};

export type BranchContent =
  | { kind: "message"; entry: BranchEntry }
  | { kind: "event"; event: ParticipantEvent };

export type BranchRun = {
  id: string;
  key: AudienceKey;
  label: string;
  entries: BranchEntry[];
  contents: BranchContent[];
  messageIDs: string[];
};

export type BranchCluster = {
  id: string;
  runs: BranchRun[];
};

export type TimelineItem =
  | { kind: "date"; id: string; date: string }
  | { kind: "event"; id: string; event: ParticipantEvent }
  | { kind: "message"; id: string; message: Message; grouped: boolean }
  | { kind: "branchCluster"; id: string; cluster: BranchCluster };

export type TimelineNames = {
  isSelf: (email: string) => boolean;
  displayName: (email: string) => string;
};

export function audienceKey(emails: Iterable<string>): AudienceKey {
  return { emails: new Set([...emails].map((email) => email.toLowerCase())) };
}

export function messageFitsFork(message: Message, audience: Set<string>): boolean {
  const involved = involvedEmails(message);
  if (involved.size === 0) return false;
  for (const email of involved) {
    if (!audience.has(email)) return false;
  }
  return true;
}

export function runContaining(messageID: string, items: TimelineItem[]): BranchRun | null {
  for (const item of items) {
    if (item.kind !== "branchCluster") continue;
    const run = item.cluster.runs.find((candidate) => candidate.messageIDs.includes(messageID));
    if (run) return run;
  }
  return null;
}

export function timelineItems(messages: Message[], names: TimelineNames): TimelineItem[] {
  const sorted = [...messages].sort((a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime());
  const keys = audienceKeys(sorted, names.isSelf);
  const runsByStart = branchRuns(sorted, keys, names);
  const consumed = new Set<string>();

  const items: TimelineItem[] = [];
  const seen = new Set<string>();
  let lastFrom: string | undefined;
  let lastDay: number | undefined;

  for (const [index, message] of sorted.entries()) {
    const involved = involvedEmails(message);
    const day = startOfDay(message.sentAt);
    if (lastDay !== day) {
      items.push({ kind: "date", id: `date-${day}`, date: message.sentAt });
      lastFrom = undefined;
      lastDay = day;
    }

    if (consumed.has(message.id)) continue;

    if (index === 0) {
      for (const email of involved) seen.add(email);
      items.push({ kind: "message", id: message.id, message, grouped: false });
      lastFrom = message.from;
      continue;
    }

    const run = runsByStart.get(message.id);
    if (run) {
      const decorated = decorateRun(run, seen);
      items.push({
        kind: "branchCluster",
        id: `cluster-${decorated.id}`,
        cluster: { id: decorated.id, runs: [decorated] },
      });
      for (const entry of run.entries) {
        for (const email of involvedEmails(entry.message)) seen.add(email);
        consumed.add(entry.message.id);
      }
      lastFrom = run.entries.at(-1)?.message.from;
      continue;
    }

    const newcomers = [...involved].filter((email) => !seen.has(email));
    const addedAsSender = newcomers.filter((email) => email === message.from.toLowerCase());
    const addedAsRecipient = newcomers.filter((email) => email !== message.from.toLowerCase());

    for (const email of addedAsSender.sort()) {
      items.push({
        kind: "event",
        id: `${message.id}-add-before-${email}`,
        event: { id: `${message.id}-add-before-${email}`, personEmail: email, kind: "added" },
      });
      lastFrom = undefined;
    }

    for (const email of involved) seen.add(email);
    const grouped = lastFrom === message.from;
    items.push({ kind: "message", id: message.id, message, grouped });
    lastFrom = message.from;

    for (const email of addedAsRecipient.sort()) {
      items.push({
        kind: "event",
        id: `${message.id}-add-after-${email}`,
        event: { id: `${message.id}-add-after-${email}`, personEmail: email, kind: "added" },
      });
      lastFrom = undefined;
    }
  }

  return coalesceBranches(items);
}

export function branchLabel(key: AudienceKey, names: TimelineNames): string {
  const others = [...key.emails]
    .filter((email) => !names.isSelf(email))
    .map((email) => names.displayName(email))
    .sort((a, b) => a.localeCompare(b));
  const includesSelf = [...key.emails].some((email) => names.isSelf(email));
  const labelNames = (includesSelf ? ["You"] : []).concat(others);
  if (labelNames.length === 0) return "Subset";
  if (labelNames.length === 1) return labelNames[0] === "You" ? "You only" : labelNames[0]!;
  if (labelNames.length === 2) return `${labelNames[0]} and ${labelNames[1]}`;
  const head = labelNames.slice(0, -1).join(", ");
  return `${head}, and ${labelNames.at(-1)}`;
}

export function namesFromPeople(
  people: Record<string, Person>,
  selfEmails: Set<string>,
): TimelineNames {
  const self = new Set([...selfEmails].map((email) => email.toLowerCase()));
  return {
    isSelf: (email) => self.has(email.toLowerCase()),
    displayName: (email) => {
      const key = email.toLowerCase();
      return people[key]?.name ?? people[email]?.name ?? email;
    },
  };
}

function involvedEmails(message: Message): Set<string> {
  return new Set([message.from, ...message.recipientEmails].map((email) => email.toLowerCase()));
}

function startOfDay(iso: string): number {
  const date = new Date(iso);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function coalesceBranches(items: TimelineItem[]): TimelineItem[] {
  const result: TimelineItem[] = [];
  let pending: BranchRun[] = [];

  const flush = () => {
    if (pending.length === 0) return;
    const first = pending[0]!;
    result.push({
      kind: "branchCluster",
      id: `cluster-${first.id}`,
      cluster: { id: first.id, runs: pending },
    });
    pending = [];
  };

  for (const item of items) {
    if (item.kind === "branchCluster") {
      pending.push(...item.cluster.runs);
    } else {
      flush();
      result.push(item);
    }
  }
  flush();
  return result;
}

function decorateRun(run: BranchRun, seenBefore: Set<string>): BranchRun {
  const seen = new Set(seenBefore);
  const contents: BranchContent[] = [];
  for (const [offset, entry] of run.entries.entries()) {
    const message = entry.message;
    const involved = involvedEmails(message);
    const newcomers = [...involved].filter((email) => !seen.has(email));
    const announceJoins = offset > 0;
    if (announceJoins) {
      for (const email of newcomers.filter((candidate) => candidate === message.from.toLowerCase()).sort()) {
        contents.push({
          kind: "event",
          event: {
            id: `${message.id}-add-before-${email}`,
            personEmail: email,
            kind: "added",
          },
        });
      }
    }
    contents.push({ kind: "message", entry });
    for (const email of involved) seen.add(email);
    if (announceJoins) {
      for (const email of newcomers.filter((candidate) => candidate !== message.from.toLowerCase()).sort()) {
        contents.push({
          kind: "event",
          event: {
            id: `${message.id}-add-after-${email}`,
            personEmail: email,
            kind: "added",
          },
        });
      }
    }
  }
  return { ...run, contents };
}

function audienceKeys(messages: Message[], isSelf: (email: string) => boolean): (AudienceKey | null)[] {
  const keys: (AudienceKey | null)[] = [];
  const seen = new Set<string>();
  for (const [index, message] of messages.entries()) {
    const involved = involvedEmails(message);
    if (index === 0) {
      for (const email of involved) seen.add(email);
      keys.push(null);
      continue;
    }
    for (const email of involved) seen.add(email);
    keys.push(branchKey(message, seen, isSelf));
  }
  return keys;
}

function branchRuns(
  messages: Message[],
  keys: (AudienceKey | null)[],
  names: TimelineNames,
): Map<string, BranchRun> {
  const runs = new Map<string, BranchRun>();
  let index = 0;
  while (index < messages.length) {
    const key = keys[index];
    if (!key) {
      index += 1;
      continue;
    }
    let audience = new Set(key.emails);
    const start = index;
    const startDay = startOfDay(messages[start]!.sentAt);
    let end = start + 1;
    while (end < messages.length) {
      const nextKey = keys[end];
      if (!nextKey) break;
      if (startOfDay(messages[end]!.sentAt) !== startDay) break;
      if (!continuesAudience(audience, nextKey.emails)) break;
      for (const email of nextKey.emails) audience.add(email);
      end += 1;
    }
    const entries: BranchEntry[] = [];
    for (let cursor = start; cursor < end; cursor++) {
      const grouped = cursor > start && messages[cursor]!.from === messages[cursor - 1]!.from;
      entries.push({ message: messages[cursor]!, grouped });
    }
    const first = messages[start]!;
    const runKey = audienceKey(audience);
    runs.set(first.id, {
      id: first.id,
      key: runKey,
      label: branchLabel(runKey, names),
      entries,
      contents: entries.map((entry) => ({ kind: "message" as const, entry })),
      messageIDs: entries.map((entry) => entry.message.id),
    });
    index = end;
  }
  return runs;
}

function continuesAudience(current: Set<string>, next: Set<string>): boolean {
  const nextSubset = [...next].every((email) => current.has(email));
  const currentSubset = [...current].every((email) => next.has(email));
  return nextSubset || currentSubset;
}

function branchKey(message: Message, room: Set<string>, isSelf: (email: string) => boolean): AudienceKey | null {
  const from = message.from.toLowerCase();
  const recips = new Set(message.recipientEmails.map((email) => email.toLowerCase()));
  // ryan@spotparking.com and ryan@spotparking.app are you when one of them is
  // your account. A reply that keeps either address is still the main thread.
  const localPart = (email: string) => email.split("@")[0] ?? "";
  const present = (email: string) => {
    if (email === from || recips.has(email)) return true;
    const name = localPart(email);
    if (!name) return false;
    const sameName = (other: string) => localPart(other) === name && (isSelf(email) || isSelf(other));
    if (sameName(from)) return true;
    for (const recip of recips) {
      if (sameName(recip)) return true;
    }
    return false;
  };
  const others = [...room].filter((email) => email !== from);
  if (others.length < 2) return null;
  if (others.every(present)) return null;
  const involved = new Set(recips);
  involved.add(from);
  return { emails: involved };
}
