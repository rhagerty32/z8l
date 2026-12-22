import {
  matchPendingSendsToGmail,
  selfEmailSet,
  type PendingSendMessage,
} from "../electron/pendingSendMatch.ts";
import type { Conversation, Message } from "./types.ts";

export type LocalOutgoing = {
  conversationID: string;
  kind: "reply" | "new";
  messageID: string;
};

export type SendSwap = { localID: string; gmailID: string };

const gmailToLocal = new Map<string, string>();
const localToGmail = new Map<string, string>();

export function rememberSentSwaps(swaps: readonly SendSwap[]): void {
  for (const swap of swaps) {
    if (!swap.localID || !swap.gmailID || swap.localID === swap.gmailID) continue;
    gmailToLocal.set(swap.gmailID, swap.localID);
    localToGmail.set(swap.localID, swap.gmailID);
  }
}

export function sentMessageRenderKey(messageID: string): string {
  return gmailToLocal.get(messageID) ?? messageID;
}

export function queuedIDForMessage(messageID: string, queuedSendIDs: readonly string[]): string | null {
  if (queuedSendIDs.includes(messageID)) return messageID;
  const localID = gmailToLocal.get(messageID);
  if (localID && queuedSendIDs.includes(localID)) return localID;
  return null;
}

export function resetSentSwapsForTests(): void {
  gmailToLocal.clear();
  localToGmail.clear();
}

function sortMessages(list: Message[]): Message[] {
  return [...list].sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt));
}

function normalizeSubject(subject: string): string {
  return subject.replace(/^\s*((re|fwd|fw)\s*:\s*)+/i, "").trim().toLowerCase();
}

function findCover(
  local: Message,
  conversations: Conversation[],
  messages: Record<string, Message[]>,
  self: Set<string>,
  pending: LocalOutgoing,
  localConversation: Conversation | undefined,
): { conversation: Conversation; message: Message } | null {
  const candidates: Message[] = [];
  const localSubject = localConversation ? normalizeSubject(localConversation.subject) : "";
  for (const conversation of conversations) {
    if (pending.kind === "reply" && conversation.id !== pending.conversationID) continue;
    if (
      pending.kind === "new" &&
      conversation.id !== pending.conversationID &&
      localSubject &&
      normalizeSubject(conversation.subject) !== localSubject
    ) {
      continue;
    }
    for (const message of messages[conversation.id] ?? []) candidates.push(message);
  }
  const matched = matchPendingSendsToGmail([local], candidates, self);
  const cover = matched.get(local.id);
  if (!cover) return null;
  const conversation = conversations.find((item) => item.id === cover.conversationID);
  if (!conversation) return null;
  return { conversation, message: cover };
}

function dropMessage(messages: Record<string, Message[]>, conversationID: string, messageID: string): void {
  const list = messages[conversationID];
  if (!list) return;
  const next = list.filter((item) => item.id !== messageID);
  if (next.length === list.length) return;
  messages[conversationID] = next;
}

/**
 * Keep in-flight local sends on an unfocused snapshot, and drop a local copy
 * once Gmail's real message (or forward/new thread) is already present.
 */
export function overlayPendingSends(input: {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  focusConversationID?: string | null;
  localConversations: Conversation[];
  localMessages: Record<string, Message[]>;
  pending: LocalOutgoing[];
  selfEmails: Iterable<string>;
}): {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  messageSwaps: SendSwap[];
  conversationSwaps: SendSwap[];
} {
  const self = selfEmailSet(null, input.selfEmails);
  let conversations = input.conversations;
  const messages: Record<string, Message[]> = { ...input.messages };
  const messageSwaps: SendSwap[] = [];
  const conversationSwaps: SendSwap[] = [];
  const readdMissing = !input.focusConversationID;

  if (input.pending.length === 0) {
    return { conversations, messages, messageSwaps, conversationSwaps };
  }

  for (const pending of input.pending) {
    const localConversation = input.localConversations.find((item) => item.id === pending.conversationID);
    const localMessage = (input.localMessages[pending.conversationID] ?? []).find(
      (item) => item.id === pending.messageID,
    );
    if (!localConversation || !localMessage) continue;

    const cover = findCover(localMessage, conversations, messages, self, pending, localConversation);
    if (cover) {
      messageSwaps.push({ localID: localMessage.id, gmailID: cover.message.id });
      dropMessage(messages, pending.conversationID, localMessage.id);
      if (pending.kind === "new" && cover.conversation.id !== pending.conversationID) {
        conversationSwaps.push({ localID: pending.conversationID, gmailID: cover.conversation.id });
        conversations = conversations.filter((item) => item.id !== pending.conversationID);
        delete messages[pending.conversationID];
      }
      continue;
    }

    if (!readdMissing) continue;

    if (pending.kind === "new" && !conversations.some((item) => item.id === pending.conversationID)) {
      conversations = [localConversation, ...conversations];
    }
    const incoming = messages[pending.conversationID] ?? [];
    if (!incoming.some((item) => item.id === pending.messageID)) {
      messages[pending.conversationID] = sortMessages([...incoming, localMessage]);
    }
  }

  rememberSentSwaps(messageSwaps);
  return { conversations, messages, messageSwaps, conversationSwaps };
}

/** Drop a leftover local reply or new-mail shell once Gmail's copy is already in state. */
export function dropCoveredLocalSend(input: {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  conversationID: string;
  messageID: string;
  createdConversation: boolean;
  selfEmails: Iterable<string>;
}): {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  dropped: boolean;
  messageSwaps: SendSwap[];
  conversationSwaps: SendSwap[];
} {
  const self = selfEmailSet(null, input.selfEmails);
  const localConversation = input.conversations.find((item) => item.id === input.conversationID);
  const localMessage = (input.messages[input.conversationID] ?? []).find((item) => item.id === input.messageID);
  if (!localConversation || !localMessage) {
    return {
      conversations: input.conversations,
      messages: input.messages,
      dropped: false,
      messageSwaps: [],
      conversationSwaps: [],
    };
  }
  const cover = findCover(
    localMessage,
    input.conversations,
    input.messages,
    self,
    {
      conversationID: input.conversationID,
      kind: input.createdConversation ? "new" : "reply",
      messageID: input.messageID,
    },
    localConversation,
  );
  if (!cover) {
    return {
      conversations: input.conversations,
      messages: input.messages,
      dropped: false,
      messageSwaps: [],
      conversationSwaps: [],
    };
  }
  const messages = { ...input.messages };
  const messageSwaps = [{ localID: localMessage.id, gmailID: cover.message.id }];
  const conversationSwaps: SendSwap[] = [];
  let conversations = input.conversations;
  if (input.createdConversation && cover.conversation.id !== input.conversationID) {
    conversationSwaps.push({ localID: input.conversationID, gmailID: cover.conversation.id });
    conversations = conversations.filter((item) => item.id !== input.conversationID);
    delete messages[input.conversationID];
  } else {
    dropMessage(messages, input.conversationID, input.messageID);
  }
  rememberSentSwaps(messageSwaps);
  return { conversations, messages, dropped: true, messageSwaps, conversationSwaps };
}

export function collectSelfEmails(account: { email: string; selfEmails?: string[] } | null | undefined): string[] {
  return [...selfEmailSet(account?.email, account?.selfEmails)];
}

export type { PendingSendMessage };
