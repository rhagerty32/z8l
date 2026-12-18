/**
 * When a thread still needs a Gmail body, and which thread the pane may paint.
 * Text is ready when every message is past the snippet. Images and raw HTML can
 * still be on the way; those must not change the first paint of the text.
 */

export type WarmMessage = {
  isPartial?: boolean;
  htmlBody?: string;
  rawHtmlBody?: string;
};

export type WarmConversation = {
  gmailThreadID?: string | null;
  forkParentID?: string | null;
};

/** True when opening this message would still change the bubble after the first paint. */
export function messageNeedsWarm(message: WarmMessage): boolean {
  if (message.isPartial) return true;
  const html = message.htmlBody ?? "";
  const raw = message.rawHtmlBody ?? "";
  if (/\bsrc\s*=\s*["']?\s*cid:/i.test(html) || /\bsrc\s*=\s*["']?\s*cid:/i.test(raw)) return true;
  if (html.trim() && !raw.trim()) return true;
  return false;
}

/** True when the thread has no text yet, or a later fetch would still change that text. */
export function threadNeedsWarm(messages: readonly WarmMessage[] | undefined): boolean {
  if (!messages || messages.length === 0) return true;
  return messages.some(messageNeedsWarm);
}

/**
 * The pane may paint this thread. A Gmail thread with only snippets is not ready.
 * A local thread, or a fork, has nothing further to fetch.
 */
export function threadTextReady(
  messages: readonly { isPartial?: boolean }[] | undefined,
  conversation?: WarmConversation,
): boolean {
  if (messages && messages.length > 0 && messages.every((message) => !message.isPartial)) return true;
  if (conversation?.forkParentID) return true;
  if (conversation && !conversation.gmailThreadID) return true;
  return false;
}

/** The pane shows the thread, or a skeleton until the text is local. */
export function threadPaneMode(ready: boolean, gaveUp: boolean): "thread" | "skeleton" {
  return ready || gaveUp ? "thread" : "skeleton";
}
