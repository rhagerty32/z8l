import { stableUuid } from "./gmailMap.js";

/**
 * A banner click. A bare id is already a conversation. `thread:<gmail thread id>` is
 * resolved with the signed-in account, the same way the mailbox ids are built.
 */
export function conversationIDFromNotification(raw: string, email: string | null | undefined): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (!text.startsWith("thread:")) return text;
  const threadId = text.slice("thread:".length).trim();
  const account = email?.trim();
  if (!threadId || !account) return null;
  return stableUuid("thread", account, threadId);
}
