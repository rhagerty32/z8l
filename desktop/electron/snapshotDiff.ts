import type { Conversation, GmailLabel, MailCache, Message, Person } from "./types.js";

export type CacheDiff = {
  upsertedConversations: Conversation[];
  messages: Record<string, Message[]>;
  removedConversationIDs: string[];
  people: Person[];
  gmailLabels?: GmailLabel[];
  conversationCount: number;
};

export function isEmptyDiff(diff: CacheDiff): boolean {
  return (
    diff.upsertedConversations.length === 0 &&
    diff.removedConversationIDs.length === 0 &&
    diff.people.length === 0 &&
    diff.gmailLabels === undefined &&
    Object.keys(diff.messages).length === 0
  );
}

/**
 * Remembers what the renderer was last sent and computes what changed by reference.
 * The cache is replaced immutably (`patchConversation`, `upsertCache`, ...), so an
 * untouched thread keeps the same object and costs one pointer compare. A false
 * positive only means a thread is sent again, never that one is missed.
 */
export class MailMirror {
  private conversations = new Map<string, Conversation>();
  private messages = new Map<string, Message[] | undefined>();
  private people = new Map<string, Person>();
  private labels: GmailLabel[] | null = null;

  /** The renderer now holds exactly `cache` (a full snapshot was just sent). */
  reset(cache: MailCache): void {
    this.conversations = new Map(cache.conversations.map((c) => [c.id, c]));
    this.messages = new Map(cache.conversations.map((c) => [c.id, cache.messages[c.id]]));
    this.people = new Map(Object.entries(cache.people));
    this.labels = cache.gmailLabels;
  }

  /**
   * True when the renderer holds an older copy of this thread's messages than `list`. Spilling such
   * a thread before the next push would drop the update (the diff only sees threads in memory), so
   * the open thread would keep showing a body without its parsed invite.
   */
  unsent(conversationID: string, list: Message[] | undefined): boolean {
    const sent = this.messages.get(conversationID);
    return sent !== undefined && list !== undefined && sent !== list;
  }

  /** Compute the change from the mirror to `cache` and advance the mirror. */
  advance(cache: MailCache): CacheDiff {
    const upserted: Conversation[] = [];
    const messages: Record<string, Message[]> = {};
    const nextConversations = new Map<string, Conversation>();
    const nextMessages = new Map<string, Message[] | undefined>();
    for (const conversation of cache.conversations) {
      nextConversations.set(conversation.id, conversation);
      const list = cache.messages[conversation.id];
      nextMessages.set(conversation.id, list);
      const sameConversation = this.conversations.get(conversation.id) === conversation;
      const sameMessages = this.messages.get(conversation.id) === list;
      if (!sameConversation) upserted.push(conversation);
      if (!sameMessages && list) messages[conversation.id] = list;
      else if (!sameConversation && list) messages[conversation.id] = list;
    }
    const removed: string[] = [];
    for (const id of this.conversations.keys()) {
      if (!nextConversations.has(id)) removed.push(id);
    }
    const people: Person[] = [];
    for (const [email, person] of Object.entries(cache.people)) {
      if (this.people.get(email) !== person) people.push(person);
    }
    const labelsChanged = this.labels !== cache.gmailLabels;

    this.conversations = nextConversations;
    this.messages = nextMessages;
    if (people.length > 0) this.people = new Map(Object.entries(cache.people));
    this.labels = cache.gmailLabels;

    return {
      upsertedConversations: upserted,
      messages,
      removedConversationIDs: removed,
      people,
      gmailLabels: labelsChanged ? cache.gmailLabels : undefined,
      conversationCount: cache.conversations.length,
    };
  }
}
