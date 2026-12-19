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
 * A draft the composer owns. The message pane does not paint it.
 * A scheduled draft stays in the pane, so a snippet there still blocks the first paint.
 */
export function isComposerDraft(message: {
  isDraft?: boolean;
  scheduledAt?: string;
  scheduleId?: string;
}): boolean {
  return Boolean(message.isDraft) && !message.scheduledAt && !message.scheduleId;
}

/** A snippet the pane will paint. An unsent draft does not count. */
export function blocksThreadPane(message: {
  isPartial?: boolean;
  isDraft?: boolean;
  scheduledAt?: string;
  scheduleId?: string;
}): boolean {
  return Boolean(message.isPartial) && !isComposerDraft(message);
}

/**
 * The pane may paint this thread. A Gmail thread with only snippets is not ready.
 * A local thread, or a fork, has nothing further to fetch.
 * An unsent draft is a snippet after each Gmail save. That must not hide messages already on screen.
 */
export function threadTextReady(
  messages: readonly { isPartial?: boolean; isDraft?: boolean; scheduledAt?: string; scheduleId?: string }[] | undefined,
  conversation?: WarmConversation,
): boolean {
  if (messages && messages.length > 0 && !messages.some(blocksThreadPane)) return true;
  if (conversation?.forkParentID) return true;
  if (conversation && !conversation.gmailThreadID) return true;
  return false;
}

/** The pane shows the thread, or a skeleton until the text is local. */
export function threadPaneMode(ready: boolean, gaveUp: boolean): "thread" | "skeleton" {
  return ready || gaveUp ? "thread" : "skeleton";
}
