import type { Mailbox } from "./types.js";

/**
 * Labels to apply after `threads.untrash`. Untrash restores the labels from before Trash,
 * which may not be the folder the reader picked.
 */
export function labelsAfterUntrash(mailbox: Mailbox): { add: string[]; remove: string[] } | null {
  if (mailbox === "inbox") return { add: ["INBOX"], remove: ["SPAM"] };
  if (mailbox === "archive") return { add: [], remove: ["INBOX", "SPAM"] };
  if (mailbox === "spam") return { add: ["SPAM"], remove: ["INBOX"] };
  return null;
}
