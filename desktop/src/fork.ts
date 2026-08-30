import { messageFitsFork, type BranchRun } from "./timeline";
import type { Conversation, Message } from "./types";

export function uniqueEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const email of emails) {
    const key = email.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(key);
  }
  return result;
}

export function forkBranchState(
  run: BranchRun,
  parent: Conversation,
  conversations: Conversation[],
  messages: Record<string, Message[]>,
): {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  forkID: string;
} | null {
  if (parent.forkParentID) return null;
  const ids = run.messageIDs;
  if (ids.length === 0) return null;
  const first = run.entries[0]?.message;
  if (!first) return null;

  const existing = conversations.find(
    (fork) =>
      fork.forkParentID === parent.id &&
      sameIDSet(fork.forkMessageIDs ?? [], ids),
  );
  if (existing) {
    return { conversations, messages, forkID: existing.id };
  }

  let participants = [...run.key.emails];
  if (participants.length === 0) {
    participants = uniqueEmails(run.entries.flatMap((entry) => [entry.message.from, ...entry.message.recipientEmails]));
  }

  const fork: Conversation = {
    ...parent,
    id: crypto.randomUUID(),
    participantEmails: participants,
    lastMessageAt: run.entries.at(-1)?.message.sentAt ?? first.sentAt,
    unread: false,
    localTitle: run.label,
    pinnedAt: null,
    forkParentID: parent.id,
    forkMessageIDs: ids,
  };

  const nextConversations = [...conversations, fork];
  const redistributed = redistributeForks(nextConversations, { ...messages });
  return { ...redistributed, forkID: fork.id };
}

export function redistributeForks(
  conversations: Conversation[],
  messages: Record<string, Message[]>,
): { conversations: Conversation[]; messages: Record<string, Message[]> } {
  const forks = conversations.filter((conversation) => conversation.forkParentID);
  if (forks.length === 0) return { conversations, messages };

  let nextConversations = [...conversations];
  const nextMessages = { ...messages };

  for (const fork of forks) {
    const parentID = fork.forkParentID;
    if (!parentID) continue;
    const audience = new Set(fork.participantEmails.map((email) => email.toLowerCase()));
    const claimed = new Set(fork.forkMessageIDs ?? []);
    for (const message of nextMessages[fork.id] ?? []) claimed.add(message.id);
    for (const message of nextMessages[parentID] ?? []) {
      if (messageFitsFork(message, audience)) claimed.add(message.id);
    }

    const byID = new Map<string, Message>();
    for (const message of [...(nextMessages[parentID] ?? []), ...(nextMessages[fork.id] ?? [])]) {
      byID.set(message.id, message);
    }

    const forkMessages: Message[] = [];
    for (const id of claimed) {
      const message = byID.get(id);
      if (!message) continue;
      forkMessages.push({ ...message, conversationID: fork.id });
    }
    forkMessages.sort((a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime());

    const nextParent = (nextMessages[parentID] ?? [])
      .filter((message) => !claimed.has(message.id))
      .map((message) => ({ ...message, conversationID: parentID }));

    nextMessages[fork.id] = forkMessages;
    nextMessages[parentID] = nextParent;

    nextConversations = nextConversations.map((conversation) => {
      if (conversation.id === fork.id) {
        return {
          ...conversation,
          forkMessageIDs: forkMessages.map((message) => message.id),
          lastMessageAt: forkMessages.at(-1)?.sentAt ?? conversation.lastMessageAt,
          participantEmails: uniqueEmails(
            forkMessages.flatMap((message) => [message.from, ...message.recipientEmails]),
          ),
        };
      }
      if (conversation.id === parentID && nextParent.at(-1)) {
        return { ...conversation, lastMessageAt: nextParent.at(-1)!.sentAt };
      }
      return conversation;
    });
  }

  return { conversations: nextConversations, messages: nextMessages };
}

export function unforkState(
  id: string,
  conversations: Conversation[],
  messages: Record<string, Message[]>,
): {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  parentID: string;
} | null {
  const fork = conversations.find((conversation) => conversation.id === id);
  const parentID = fork?.forkParentID;
  if (!fork || !parentID) return null;
  const moving = (messages[id] ?? []).map((message) => ({ ...message, conversationID: parentID }));
  const parentMessages = [...(messages[parentID] ?? []), ...moving].sort(
    (a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime(),
  );
  const nextMessages = { ...messages, [parentID]: parentMessages };
  delete nextMessages[id];
  const conversationsWithoutFork = conversations.filter((conversation) => conversation.id !== id);
  const nextConversations = conversationsWithoutFork.map((conversation) =>
    conversation.id === parentID
      ? { ...conversation, lastMessageAt: parentMessages.at(-1)?.sentAt ?? conversation.lastMessageAt }
      : conversation,
  );
  return { conversations: nextConversations, messages: nextMessages, parentID };
}

/** Parent ↔ fork or sibling forks — used to animate thread navigation. */
export function isForkNavigation(
  from: Conversation | null | undefined,
  to: Conversation | null | undefined,
): boolean {
  if (!from || !to || from.id === to.id) return false;
  if (from.forkParentID === to.id || to.forkParentID === from.id) return true;
  return Boolean(from.forkParentID && from.forkParentID === to.forkParentID);
}

export function forkNavDirection(
  from: Conversation,
  to: Conversation,
): "into" | "back" {
  if (to.forkParentID === from.id) return "into";
  if (from.forkParentID === to.id) return "back";
  return "into";
}

function sameIDSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}
