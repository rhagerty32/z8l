import type { Conversation, Message } from "./types.js";

export function messageFitsFork(message: Message, audience: Set<string>): boolean {
  const involved = new Set([message.from, ...message.recipientEmails].map((email) => email.toLowerCase()));
  if (involved.size === 0) return false;
  for (const email of involved) {
    if (!audience.has(email)) return false;
  }
  return true;
}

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

export function redistributeForks(cache: {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
}): { conversations: Conversation[]; messages: Record<string, Message[]> } {
  const forks = cache.conversations.filter((conversation) => conversation.forkParentID);
  if (forks.length === 0) return { conversations: cache.conversations, messages: cache.messages };

  let conversations = [...cache.conversations];
  const messages = { ...cache.messages };

  for (const fork of forks) {
    const parentID = fork.forkParentID;
    if (!parentID) continue;
    const parent = conversations.find((conversation) => conversation.id === parentID);
    if (!parent) {
      // The parent is gone (deleted, or its account was cleared). Promote
      // the fork to a standalone thread instead of leaving it pointing at
      // a missing parent, where list logic can hide it everywhere.
      conversations = conversations.map((conversation) =>
        conversation.id === fork.id
          ? { ...conversation, forkParentID: undefined, forkMessageIDs: undefined }
          : conversation,
      );
      continue;
    }
    const parentMessages = messages[parentID];
    const forkLoaded = messages[fork.id];
    if (!parentMessages?.length && !forkLoaded?.length) {
      // Both sides are cold (spilled to SQLite). Redistributing from no
      // messages used to erase the fork: claimed ids and the audience were
      // overwritten empty, and it could never re-claim its messages. Only
      // the parent's mailbox state propagates while cold.
      conversations = conversations.map((conversation) =>
        conversation.id === fork.id
          ? { ...conversation, mailbox: parent.mailbox, inboxTab: parent.inboxTab }
          : conversation,
      );
      continue;
    }
    const audience = new Set(fork.participantEmails.map((email) => email.toLowerCase()));
    const claimed = new Set(fork.forkMessageIDs ?? []);
    for (const message of forkLoaded ?? []) claimed.add(message.id);
    for (const message of parentMessages ?? []) {
      if (messageFitsFork(message, audience)) claimed.add(message.id);
    }

    const byID = new Map<string, Message>();
    for (const message of [...(parentMessages ?? []), ...(forkLoaded ?? [])]) {
      byID.set(message.id, message);
    }

    const forkMessages: Message[] = [];
    for (const id of claimed) {
      const message = byID.get(id);
      if (!message) continue;
      forkMessages.push({ ...message, conversationID: fork.id });
    }
    forkMessages.sort((a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime());

    const nextParent = (parentMessages ?? [])
      .filter((message) => !claimed.has(message.id))
      .map((message) => ({ ...message, conversationID: parentID }));
    const removedFromParent = (parentMessages?.length ?? 0) - nextParent.length;

    // Claimed ids whose messages are not loaded may be spilled, not
    // deleted. Keep them unless both sides are provably fully loaded
    // (loaded count reaches the stamped messageCount), in which case a
    // missing claimed message really is gone and must not resurrect.
    const fullyLoaded =
      typeof parent.messageCount === "number" &&
      (parentMessages?.length ?? 0) + forkMessages.length >= parent.messageCount &&
      (typeof fork.messageCount !== "number" || (forkLoaded?.length ?? 0) >= fork.messageCount);
    const forkMessageIDs = fullyLoaded
      ? forkMessages.map((message) => message.id)
      : [...new Set([...forkMessages.map((message) => message.id), ...claimed])];

    messages[fork.id] = forkMessages;
    if (parentMessages) messages[parentID] = nextParent;

    conversations = conversations.map((conversation) => {
      if (conversation.id === fork.id) {
        const last = forkMessages.at(-1);
        return {
          ...conversation,
          // A fork lives where its parent lives: archiving/trashing the
          // parent must not leave the fork behind in the inbox.
          mailbox: parent.mailbox,
          inboxTab: parent.inboxTab,
          forkMessageIDs,
          lastMessageAt: last?.sentAt ?? conversation.lastMessageAt,
          // The audience is the fork's identity. Recomputing it from the
          // claimed messages lets it creep (a cc'd address joins, then
          // future mail to that address is claimed too).
          participantEmails:
            conversation.participantEmails.length > 0
              ? uniqueEmails(conversation.participantEmails)
              : uniqueEmails(forkMessages.flatMap((message) => [message.from, ...message.recipientEmails])),
          ...(forkMessages.length > 0
            ? {
                unread: forkMessages.some((message) => message.unread && !message.isDraft),
                messageCount: forkMessageIDs.length,
                lastFrom: last?.from ?? conversation.lastFrom,
              }
            : {}),
        };
      }
      if (conversation.id === parentID && removedFromParent > 0 && nextParent.at(-1)) {
        return { ...conversation, lastMessageAt: nextParent.at(-1)!.sentAt };
      }
      return conversation;
    });
  }

  return { conversations, messages };
}

export type PersistForkPayload = {
  fork: Conversation;
  parent: Conversation;
  forkMessages: Message[];
  parentMessages: Message[];
};

export type PersistUnforkPayload = {
  forkID: string;
  parent: Conversation;
  parentMessages: Message[];
};

export function applyPersistUnfork(
  cache: { conversations: Conversation[]; messages: Record<string, Message[]> },
  payload: PersistUnforkPayload,
): { conversations: Conversation[]; messages: Record<string, Message[]> } {
  const conversations = cache.conversations
    .filter((conversation) => conversation.id !== payload.forkID)
    .map((conversation) => (conversation.id === payload.parent.id ? payload.parent : conversation));
  const messages = { ...cache.messages, [payload.parent.id]: payload.parentMessages };
  delete messages[payload.forkID];
  return { conversations, messages };
}

export function applyPersistFork(
  cache: { conversations: Conversation[]; messages: Record<string, Message[]> },
  payload: PersistForkPayload,
): { conversations: Conversation[]; messages: Record<string, Message[]> } {
  const withoutFork = cache.conversations.filter((conversation) => conversation.id !== payload.fork.id);
  const conversations = withoutFork.map((conversation) =>
    conversation.id === payload.parent.id ? payload.parent : conversation,
  );
  conversations.push(payload.fork);
  return redistributeForks({
    conversations,
    messages: {
      ...cache.messages,
      [payload.parent.id]: payload.parentMessages,
      [payload.fork.id]: payload.forkMessages,
    },
  });
}
