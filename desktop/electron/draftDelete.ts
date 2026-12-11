import { withMessageFace } from "./conversationFace.js";
import type { Conversation, MailCache, Message } from "./types.js";
import type { Restore } from "./writeRollback.js";

/** The two Gmail calls a draft delete needs. `GmailAPIClient` has both; tests pass a fake. */
export type DraftDeleteClient = {
  draftIdsForMessages(messageIds: string[]): Promise<Map<string, string>>;
  deleteDraft(draftId: string): Promise<void>;
};

function isNotFound(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { status?: unknown }).status === 404);
}

/** IDs the renderer keeps for parked new messages. They live only in renderer storage, never in main's cache. */
export function isLocalComposeDraftID(id: string): boolean {
  return id.startsWith("local-draft:");
}

/**
 * The Gmail drafts to delete in a conversation: every draft message with a Gmail ID, or only the given
 * ones. Real (non-draft) messages are never picked, so deleting a reply draft cannot touch the thread.
 */
export function pickDraftMessages(messages: Message[], messageIDs?: string[]): Message[] {
  const only = messageIDs ? new Set(messageIDs) : null;
  return messages.filter(
    (message) => message.isDraft === true && Boolean(message.gmailMessageID) && (!only || only.has(message.id)),
  );
}

export type DraftRemoval = {
  cache: MailCache;
  /** The draft messages taken out of the cache. Empty means nothing changed. */
  removed: Message[];
  /** True when no messages were left and the whole conversation was dropped. */
  removedConversation: boolean;
  /** Put back the given removed messages (default: all of them) after a failed Gmail delete. */
  restore: (messages?: Message[]) => Restore;
};

/**
 * Optimistically take the picked drafts out of the cache. A conversation left with no messages is
 * removed. A Drafts conversation that still has real messages is filed under Archive, which is what
 * Gmail's labels give it once DRAFT is gone (it had no INBOX, SENT, TRASH or SPAM to be in Drafts).
 */
export function removeDraftMessages(cache: MailCache, conversationID: string, messageIDs?: string[]): DraftRemoval {
  const index = cache.conversations.findIndex((c) => c.id === conversationID);
  const before = cache.conversations[index];
  const list = cache.messages[conversationID] ?? [];
  const removed = pickDraftMessages(list, messageIDs);
  const noop: DraftRemoval = { cache, removed: [], removedConversation: false, restore: () => (current) => current };
  if (!before || removed.length === 0) return noop;

  const drop = new Set(removed.map((message) => message.id));
  const remaining = list.filter((message) => !drop.has(message.id));
  const stillOpenDraft = remaining.some((message) => message.isDraft && !message.scheduledAt && !message.scheduleId);
  const threadID = before.gmailThreadID;
  const listed = cache.listPrefixes?.["box:drafts"];
  const prefixIndex = threadID && listed ? listed.indexOf(threadID) : -1;
  const dropPrefix = prefixIndex >= 0 && !stillOpenDraft;
  let next: MailCache;
  let removedConversation = false;
  if (remaining.length === 0) {
    const messages = { ...cache.messages };
    delete messages[conversationID];
    next = { ...cache, conversations: cache.conversations.filter((c) => c.id !== conversationID), messages };
    removedConversation = true;
  } else {
    const last = remaining.at(-1)!;
    const patch: Partial<Conversation> = { lastMessageAt: last.sentAt };
    if (before.mailbox === "drafts" && remaining.every((message) => !message.isDraft)) {
      patch.mailbox = "archive";
      patch.inboxTab = null;
    }
    next = {
      ...cache,
      conversations: cache.conversations.map((c) =>
        c.id === conversationID ? withMessageFace({ ...c, ...patch }, remaining) : c,
      ),
      messages: { ...cache.messages, [conversationID]: remaining },
    };
  }
  if (dropPrefix && threadID) {
    next = {
      ...next,
      listPrefixes: {
        ...next.listPrefixes,
        "box:drafts": (next.listPrefixes?.["box:drafts"] ?? []).filter((id) => id !== threadID),
      },
    };
  }

  const restore = (subset: Message[] = removed): Restore => {
    const back = subset.filter((message) => drop.has(message.id));
    return (current) => {
      if (back.length === 0) return current;
      const exists = current.conversations.some((c) => c.id === conversationID);
      const conversations = [...current.conversations];
      if (!exists) conversations.splice(Math.min(index, conversations.length), 0, before);
      const have = current.messages[conversationID] ?? [];
      const known = new Set(have.map((message) => message.id));
      const merged = [...have, ...back.filter((message) => !known.has(message.id))].sort((a, b) =>
        a.sentAt.localeCompare(b.sentAt),
      );
      const listPrefixes = current.listPrefixes ? { ...current.listPrefixes } : undefined;
      if (dropPrefix && threadID && listPrefixes) {
        const row = listPrefixes["box:drafts"] ? [...listPrefixes["box:drafts"]] : [];
        if (!row.includes(threadID)) row.splice(Math.min(prefixIndex, row.length), 0, threadID);
        listPrefixes["box:drafts"] = row;
      }
      return {
        ...current,
        ...(listPrefixes ? { listPrefixes } : {}),
        conversations: conversations.map((c) =>
          c.id === conversationID
            ? withMessageFace(
                {
                  ...c,
                  mailbox: before.mailbox,
                  inboxTab: before.inboxTab,
                  lastMessageAt: merged.at(-1)?.sentAt ?? c.lastMessageAt,
                },
                merged,
              )
            : c,
        ),
        messages: { ...current.messages, [conversationID]: merged },
      };
    };
  };

  return { cache: next, removed, removedConversation, restore };
}

/**
 * Delete the given draft messages in Gmail with `drafts.delete`. Gmail drafts cannot be trashed or
 * relabeled, so this is the only call that removes them. A draft that is already gone (no draft ID
 * found, or a 404) counts as deleted. Returns the messages whose delete failed and the first error.
 */
export async function deleteGmailDrafts(
  client: DraftDeleteClient,
  messages: Message[],
): Promise<{ failed: Message[]; error?: unknown }> {
  const targets = messages.filter((message) => message.gmailMessageID);
  if (targets.length === 0) return { failed: [] };
  let ids: Map<string, string>;
  try {
    ids = await client.draftIdsForMessages(targets.map((message) => message.gmailMessageID as string));
  } catch (error) {
    return { failed: targets, error };
  }
  const failed: Message[] = [];
  let firstError: unknown;
  for (const message of targets) {
    const draftId = ids.get(message.gmailMessageID as string);
    if (!draftId) continue;
    try {
      await client.deleteDraft(draftId);
    } catch (error) {
      if (isNotFound(error)) continue;
      failed.push(message);
      firstError ??= error;
    }
  }
  return failed.length ? { failed, error: firstError } : { failed };
}
