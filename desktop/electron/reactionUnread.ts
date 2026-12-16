import { threadUnreadWithoutReactions } from "./gmailMap.js";
import type { Conversation, Message } from "./types.js";

function liftingReaction(list: Message[] | undefined, conversation: Conversation): Message | null {
  if (!list) return null;
  let best: Message | null = null;
  let bestAt = 0;
  const currentAt = Date.parse(conversation.lastMessageAt);
  for (const message of list) {
    if (!message.reaction?.emoji) continue;
    const at = Date.parse(message.sentAt);
    // Gmail can count the thread unread and still omit UNREAD on the reaction message.
    if (!message.unread && !(at > currentAt)) continue;
    if (at >= bestAt) {
      best = message;
      bestAt = at;
    }
  }
  return best;
}

/**
 * A reaction email does not make a normal thread unread.
 * A reaction in a forward subthread does: that subthread stays unread, and its time follows the reaction.
 */
export function withoutReactionUnread(conversations: Conversation[], messages: Record<string, Message[]>): Conversation[] {
  return conversations.map((conversation) => {
    const list = messages[conversation.id];
    if (conversation.forwardParentID) {
      const reaction = liftingReaction(list, conversation);
      if (reaction) {
        const currentAt = Date.parse(conversation.lastMessageAt);
        const reactionAt = Date.parse(reaction.sentAt);
        const lastMessageAt = reactionAt > currentAt ? reaction.sentAt : conversation.lastMessageAt;
        if (conversation.unread && lastMessageAt === conversation.lastMessageAt) return conversation;
        return { ...conversation, unread: true, lastMessageAt };
      }
    }
    if (!conversation.unread) return conversation;
    if (!list?.some((message) => message.reaction?.emoji)) return conversation;
    return threadUnreadWithoutReactions(list, true) ? conversation : { ...conversation, unread: false };
  });
}

export function repairReactionUnread<T extends { conversations: Conversation[]; messages: Record<string, Message[]> }>(cache: T): T {
  const conversations = withoutReactionUnread(cache.conversations, cache.messages);
  if (conversations.every((conversation, index) => conversation === cache.conversations[index])) return cache;
  return { ...cache, conversations };
}
