import type { Conversation, MailCache } from "./types.js";

/** Returns the cache with a failed optimistic change put back. */
export type Restore = (current: MailCache) => MailCache;

function patch(cache: MailCache, id: string, fields: Partial<Conversation>): MailCache {
  return { ...cache, conversations: cache.conversations.map((c) => (c.id === id ? { ...c, ...fields } : c)) };
}

const keep: Restore = (current) => current;

/**
 * Remember the fields an optimistic patch is about to overwrite. Restoring sets only
 * those fields, so a poll that changed something else in the meantime is kept. Message
 * unread flags are restored only if no poll changed the message set since.
 */
export function restoreConversationFields(
  cache: MailCache,
  conversationID: string,
  keys: (keyof Conversation)[],
  withMessages = false,
): Restore {
  const before = cache.conversations.find((c) => c.id === conversationID);
  if (!before) return keep;
  const prev: Partial<Conversation> = {};
  for (const key of keys) (prev as Record<string, unknown>)[key] = before[key];
  const prevMessages = withMessages ? cache.messages[conversationID] : undefined;
  return (current) => {
    let next = patch(current, conversationID, prev);
    const now = next.messages[conversationID];
    if (prevMessages && now && now.length === prevMessages.length) {
      next = { ...next, messages: { ...next.messages, [conversationID]: prevMessages } };
    }
    return next;
  };
}

/** Remember a conversation that is about to be removed so a failed delete can bring it back. */
export function restoreRemovedConversation(cache: MailCache, conversationID: string): Restore {
  const index = cache.conversations.findIndex((c) => c.id === conversationID);
  const conversation = cache.conversations[index];
  const messages = cache.messages[conversationID];
  if (!conversation) return keep;
  return (current) => {
    if (current.conversations.some((c) => c.id === conversationID)) return current;
    const conversations = [...current.conversations];
    conversations.splice(Math.min(index, conversations.length), 0, conversation);
    return {
      ...current,
      conversations,
      messages: messages ? { ...current.messages, [conversationID]: messages } : current.messages,
    };
  };
}
