import type { Conversation, GmailLabel, Message, Person } from "../types";
import type { CalendarEvent, Space, SpaceKeywordRule, SpaceRules } from "./spaceTypes";
import { includedBy, isExcluded, normalizeAddress } from "./spaceRules.ts";

/** Everything a Space reads. All of it is already on this Mac. */
export type SpaceSource = {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  people: Record<string, Person>;
  gmailLabels: GmailLabel[];
  /** The signed-in address and its send-as aliases, lowercase. */
  self: string[];
  events?: CalendarEvent[];
};

export type SpaceMatch = {
  /** Newest first. */
  threads: Conversation[];
  threadIds: Set<string>;
  /** Threads kept out only by an exclusion, per exclusion entry. */
  excluded: { rule: string; threads: number }[];
  excludedThreads: number;
  /** Calendar events with at least one member attending, newest start first. */
  meetings: CalendarEvent[];
};

const HIDDEN_BOXES = new Set(["trash", "spam"]);

/** Every address on a thread: the list row's participants plus any loaded message headers. */
export function threadAddresses(conversation: Conversation, messages: Message[] | undefined): string[] {
  const out = new Set<string>();
  for (const raw of conversation.participantEmails) out.add(normalizeAddress(raw));
  if (conversation.lastFrom) out.add(normalizeAddress(conversation.lastFrom));
  for (const message of messages ?? []) {
    out.add(normalizeAddress(message.from));
    for (const to of message.recipientEmails) out.add(normalizeAddress(to));
  }
  out.delete("");
  return [...out];
}

function labelNames(conversation: Conversation, labels: GmailLabel[]): string[] {
  if (!conversation.userLabelIDs?.length) return [];
  const byId = new Map(labels.map((label) => [label.id, label.name.toLowerCase()]));
  return conversation.userLabelIDs.map((id) => byId.get(id) ?? "").filter(Boolean);
}

export function keywordRuleHits(rule: SpaceKeywordRule, conversation: Conversation, labels: GmailLabel[]): boolean {
  const needle = rule.value.trim().toLowerCase();
  if (!needle) return false;
  if (rule.kind === "label") return labelNames(conversation, labels).some((name) => name === needle || name.endsWith(`/${needle}`));
  const subject = `${conversation.localTitle ?? ""} ${conversation.subject}`.toLowerCase();
  if (rule.kind === "subject") return subject.includes(needle);
  return subject.includes(needle) || (conversation.preview ?? "").toLowerCase().includes(needle);
}

export type ThreadVerdict =
  | { kind: "in"; via: "people" | "keyword" }
  /** Would have matched, but every matching address is excluded. */
  | { kind: "excluded"; rules: string[] }
  | { kind: "out" };

/**
 * Decide one thread. An address counts when a domain or email rule includes it and no exclusion
 * covers it. Keyword and label rules pull in threads from personal addresses, but never a thread
 * where every other person is excluded: an exclusion always wins.
 */
export function judgeThread(
  conversation: Conversation,
  messages: Message[] | undefined,
  rules: SpaceRules,
  labels: GmailLabel[],
  self: ReadonlySet<string>,
): ThreadVerdict {
  if (HIDDEN_BOXES.has(conversation.mailbox)) return { kind: "out" };
  const others = threadAddresses(conversation, messages).filter((email) => !self.has(email));
  let member = false;
  const hitExclusions = new Set<string>();
  let allExcluded = others.length > 0;
  for (const email of others) {
    const excludedBy = isExcluded(email, rules);
    if (excludedBy) {
      if (includedBy(email, rules)) hitExclusions.add(excludedBy);
      continue;
    }
    allExcluded = false;
    if (includedBy(email, rules)) member = true;
  }
  if (member) return { kind: "in", via: "people" };
  if (!allExcluded && rules.keywordRules.some((rule) => keywordRuleHits(rule, conversation, labels))) {
    return { kind: "in", via: "keyword" };
  }
  if (hitExclusions.size > 0) return { kind: "excluded", rules: [...hitExclusions] };
  if (allExcluded && others.length && rules.keywordRules.some((rule) => keywordRuleHits(rule, conversation, labels))) {
    return { kind: "excluded", rules: others.map((email) => isExcluded(email, rules)!).filter(Boolean) };
  }
  return { kind: "out" };
}

export function eventInSpace(event: CalendarEvent, rules: SpaceRules, self: ReadonlySet<string>): boolean {
  if (event.status === "cancelled") return false;
  const addresses = [...event.attendees, event.organizer ?? ""].map(normalizeAddress).filter((e) => e && !self.has(e));
  if (addresses.some((email) => includedBy(email, rules) && !isExcluded(email, rules))) return true;
  const title = event.title.toLowerCase();
  return rules.keywordRules.some((rule) => rule.kind !== "label" && rule.value.trim() && title.includes(rule.value.trim().toLowerCase()));
}

export function selfSet(self: string[]): Set<string> {
  return new Set(self.map(normalizeAddress).filter(Boolean));
}

type JudgeHit = {
  conversation: Conversation;
  messages: Message[] | undefined;
  labels: GmailLabel[];
  selfKey: string;
  verdict: ThreadVerdict;
};

const judgeCache = new WeakMap<SpaceRules, Map<string, JudgeHit>>();

function cachedJudge(
  rules: SpaceRules,
  conversation: Conversation,
  messages: Message[] | undefined,
  labels: GmailLabel[],
  self: ReadonlySet<string>,
  selfKey: string,
): ThreadVerdict {
  let bucket = judgeCache.get(rules);
  if (!bucket) {
    bucket = new Map();
    judgeCache.set(rules, bucket);
  }
  const hit = bucket.get(conversation.id);
  if (
    hit &&
    hit.conversation === conversation &&
    hit.messages === messages &&
    hit.labels === labels &&
    hit.selfKey === selfKey
  ) {
    return hit.verdict;
  }
  const verdict = judgeThread(conversation, messages, rules, labels, self);
  bucket.set(conversation.id, { conversation, messages, labels, selfKey, verdict });
  return verdict;
}

export function matchSpace(space: Pick<Space, "rules" | "manualThreads" | "excludedThreads">, source: SpaceSource): SpaceMatch {
  const self = selfSet(source.self);
  const selfKey = source.self.join("\n");
  const threads: Conversation[] = [];
  const excludedCounts = new Map<string, number>();
  let excludedThreads = 0;
  // Collaborative Spaces: an excluded thread is out whatever the rules say; a hand-added one is in.
  const out = new Set(space.excludedThreads ?? []);
  const manual = new Set(space.manualThreads ?? []);
  for (const conversation of source.conversations) {
    if (out.has(conversation.id)) {
      excludedThreads += 1;
      continue;
    }
    if (manual.has(conversation.id) && !HIDDEN_BOXES.has(conversation.mailbox)) {
      threads.push(conversation);
      continue;
    }
    const verdict = cachedJudge(
      space.rules,
      conversation,
      source.messages[conversation.id],
      source.gmailLabels,
      self,
      selfKey,
    );
    if (verdict.kind === "in") threads.push(conversation);
    else if (verdict.kind === "excluded") {
      excludedThreads += 1;
      for (const rule of new Set(verdict.rules)) excludedCounts.set(rule, (excludedCounts.get(rule) ?? 0) + 1);
    }
  }
  threads.sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt));
  const meetings = (source.events ?? [])
    .filter((event) => eventInSpace(event, space.rules, self))
    .sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  return {
    threads,
    threadIds: new Set(threads.map((thread) => thread.id)),
    excluded: space.rules.exclusions.map((rule) => ({ rule, threads: excludedCounts.get(rule) ?? 0 })),
    excludedThreads,
    meetings,
  };
}
