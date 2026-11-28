import type { Conversation, GmailLabel, Message, Person } from "./types";
import type { MailDelta } from "./desktopApi";

/** The mailbox as the main process sent it, before the renderer's own overlays. */
export type RawMailbox = {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  people: Record<string, Person>;
  gmailLabels: GmailLabel[] | undefined;
};

/**
 * Apply a delta to the last mailbox received. Replaced conversations keep their
 * place, new ones are appended, removed ones drop out. Returns null when the result
 * does not have the size the sender says it should, which means a push was missed.
 */
export function mergeMailDelta(prev: RawMailbox, delta: MailDelta): RawMailbox | null {
  const removed = new Set(delta.removedConversationIDs);
  const replacements = new Map(delta.upsertedConversations.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const conversations: Conversation[] = [];
  for (const conversation of prev.conversations) {
    if (removed.has(conversation.id)) continue;
    seen.add(conversation.id);
    conversations.push(replacements.get(conversation.id) ?? conversation);
  }
  for (const conversation of delta.upsertedConversations) {
    if (!seen.has(conversation.id) && !removed.has(conversation.id)) conversations.push(conversation);
  }
  if (conversations.length !== delta.conversationCount) return null;

  const messages = { ...prev.messages, ...delta.messages };
  for (const id of removed) delete messages[id];

  let people = prev.people;
  if (delta.people.length > 0) {
    people = { ...prev.people };
    for (const person of delta.people) people[person.email] = person;
  }

  return { conversations, messages, people, gmailLabels: delta.gmailLabels ?? prev.gmailLabels };
}
