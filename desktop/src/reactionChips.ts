import { useMemo } from "react";
import type { Message } from "./types";
import { isSelf, reactionEmailsFor, type ReactionViewer } from "./reactionRules.ts";
import { usePendingReactions, useSentReactionCache } from "./messageReactions.ts";

export type ReactionChip = {
  emoji: string;
  /** Display names of who reacted, "You" first. */
  names: string[];
  count: number;
  mine: boolean;
  /** Your copy is still in the undo window, or sending. */
  pending: boolean;
  sending: boolean;
};

export function reactionChipsFor(
  message: Message,
  thread: readonly Message[],
  viewer: ReactionViewer,
  pending: readonly { messageID: string; emoji: string; state: "pending" | "sending" }[],
  sentCache: readonly { messageID: string; emoji: string; gmailMessageID: string }[],
  nameFor: (email: string, message: Message) => string,
): ReactionChip[] {
  const chips = new Map<string, ReactionChip>();
  const add = (emoji: string, name: string, mine: boolean) => {
    const chip = chips.get(emoji) ?? { emoji, names: [], count: 0, mine: false, pending: false, sending: false };
    if (!chip.names.includes(name)) chip.names.push(name);
    chip.count += 1;
    chip.mine = chip.mine || mine;
    chips.set(emoji, chip);
  };
  const emails = reactionEmailsFor(message, thread);
  const syncedGmailIDs = new Set(emails.map((email) => email.gmailMessageID).filter(Boolean));
  for (const email of emails) {
    const mine = isSelf(email.from, viewer) || Boolean(email.fromSelf);
    add(email.reaction!.emoji!, mine ? "You" : nameFor(email.from, email), mine);
  }
  // Your sent reactions that Gmail has not synced back into the thread yet.
  for (const cached of sentCache) {
    if (cached.messageID !== message.id) continue;
    if (cached.gmailMessageID && syncedGmailIDs.has(cached.gmailMessageID)) continue;
    const chip = chips.get(cached.emoji);
    if (chip?.mine) continue;
    add(cached.emoji, "You", true);
  }
  for (const item of pending) {
    if (item.messageID !== message.id) continue;
    const chip = chips.get(item.emoji);
    if (chip?.mine) continue;
    add(item.emoji, "You", true);
    const next = chips.get(item.emoji)!;
    next.pending = true;
    next.sending = item.state === "sending";
  }
  return [...chips.values()].map((chip) => ({
    ...chip,
    names: chip.names.includes("You") ? ["You", ...chip.names.filter((name) => name !== "You")] : chip.names,
  }));
}

export function useReactionChips(
  message: Message,
  thread: readonly Message[],
  viewer: ReactionViewer,
  nameFor: (email: string, message: Message) => string,
): ReactionChip[] {
  const pending = usePendingReactions();
  const sentCache = useSentReactionCache();
  return useMemo(
    () => reactionChipsFor(message, thread, viewer, pending, sentCache, nameFor),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [message, thread, viewer.selfEmails, pending, sentCache],
  );
}
