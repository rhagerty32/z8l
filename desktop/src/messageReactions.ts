import { useSyncExternalStore } from "react";
import { pushActionToast } from "./actionToast.ts";
import { desktopAPI, type SendReactionPayload } from "./desktopApi.ts";

/**
 * Your outgoing emoji reactions. Each one is a real Gmail reaction email (a reply in the thread with
 * the text/vnd.google.email-reaction+json part). The chip shows at once; after the undo-send window the
 * reaction goes out through the Gmail send path. If the send fails the chip is removed and a toast
 * offers Retry. Until Gmail's copy of the reaction email syncs back, a small local cache remembers it so
 * the chip does not blink away; once the reaction email is in the thread, it is the source of truth.
 *
 * Gmail cannot take a reaction back once it is sent (only Undo during its undo-send window), so z8l only
 * lets you undo while the reaction is still waiting to go out.
 */
export const REACTIONS_KEY = "z8l-message-reactions";
/** Matches the undo-send window for normal mail. */
export const REACTION_UNDO_MS = 5000;
const SENT_CACHE_CAP = 500;

export type PendingReaction = {
  key: string;
  /** Local message id of the target. */
  messageID: string;
  emoji: string;
  state: "pending" | "sending";
};

type SentReaction = {
  messageID: string;
  emoji: string;
  gmailMessageID: string;
  sentAt: number;
};

export type ReactionSender = (payload: SendReactionPayload) => Promise<{ gmailMessageID: string; demo?: boolean }>;

let pending: PendingReaction[] = [];
let sent: SentReaction[] | null = null;
let snapshotPending: readonly PendingReaction[] = Object.freeze([]);
let snapshotSent: readonly SentReaction[] = Object.freeze([]);
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let seq = 0;
let senderOverride: ReactionSender | null = null;
let undoMs = REACTION_UNDO_MS;

function readSent(): SentReaction[] {
  if (sent) return sent;
  sent = [];
  try {
    const raw = globalThis.localStorage?.getItem(REACTIONS_KEY);
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (!item || typeof item !== "object") continue;
        const row = item as Partial<SentReaction>;
        if (typeof row.messageID === "string" && typeof row.emoji === "string") {
          sent.push({
            messageID: row.messageID,
            emoji: row.emoji,
            gmailMessageID: typeof row.gmailMessageID === "string" ? row.gmailMessageID : "",
            sentAt: typeof row.sentAt === "number" ? row.sentAt : 0,
          });
        }
      }
    }
  } catch {
    /* a broken cache just means waiting for Gmail's copy */
  }
  return sent;
}

function writeSent() {
  try {
    globalThis.localStorage?.setItem(REACTIONS_KEY, JSON.stringify(readSent().slice(-SENT_CACHE_CAP)));
  } catch {
    /* cache only */
  }
}

function emit() {
  snapshotPending = Object.freeze([...pending]);
  snapshotSent = Object.freeze([...readSent()]);
  for (const listener of listeners) listener();
}

export function subscribeReactions(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPendingReactions(): readonly PendingReaction[] {
  return snapshotPending;
}

export function getSentReactionCache(): readonly SentReaction[] {
  if (!sent) {
    readSent();
    snapshotSent = Object.freeze([...sent!]);
  }
  return snapshotSent;
}

export function usePendingReactions(): readonly PendingReaction[] {
  return useSyncExternalStore(subscribeReactions, getPendingReactions, () => snapshotPending);
}

export function useSentReactionCache(): readonly SentReaction[] {
  return useSyncExternalStore(subscribeReactions, getSentReactionCache, () => snapshotSent);
}

async function isDemoMode(api: NonNullable<ReturnType<typeof desktopAPI>>): Promise<boolean> {
  try {
    const boot = await api.bootstrap?.();
    return Boolean(boot && boot.dataMode !== "real");
  } catch {
    return false;
  }
}

async function defaultSender(payload: SendReactionPayload) {
  const api = desktopAPI();
  if (!api?.sendReaction) {
    // Browser preview and demo mode have no Gmail to send through; the chip just stays.
    if (!api || (await isDemoMode(api))) return { gmailMessageID: "", demo: true };
    throw new Error("Update z8l to send reactions through Gmail.");
  }
  const result = await api.sendReaction(payload);
  return result ?? { gmailMessageID: "", demo: true };
}

export type ReactArgs = {
  messageID: string;
  emoji: string;
  payload: SendReactionPayload;
  /** Called when the undo window ends and the send starts, for UI that tracks it. */
  onSent?: () => void;
};

/**
 * Queue a reaction. Shows the chip now and sends after the undo window. Returns the key, or null if the
 * same emoji is already queued on this message.
 */
export function reactToMessage(args: ReactArgs): string | null {
  if (!args.messageID || !args.emoji) return null;
  if (pending.some((item) => item.messageID === args.messageID && item.emoji === args.emoji)) return null;
  seq += 1;
  const key = `reaction-${seq}`;
  pending = [...pending, { key, messageID: args.messageID, emoji: args.emoji, state: "pending" }];
  emit();
  const timer = setTimeout(() => void flushReaction(key, args), undoMs);
  timers.set(key, timer);
  pushActionToast({
    id: `reaction-undo-${key}`,
    verb: `Reacted ${args.emoji}`,
    undoable: false,
    action: { label: "Undo", run: () => undoReaction(key) },
  });
  return key;
}

/** Take back a reaction that has not gone out yet. Returns false once it is sending or sent. */
export function undoReaction(key: string): boolean {
  const item = pending.find((row) => row.key === key);
  if (!item || item.state !== "pending") return false;
  const timer = timers.get(key);
  if (timer) clearTimeout(timer);
  timers.delete(key);
  pending = pending.filter((row) => row.key !== key);
  emit();
  return true;
}

async function flushReaction(key: string, args: ReactArgs) {
  timers.delete(key);
  const item = pending.find((row) => row.key === key);
  if (!item) return;
  pending = pending.map((row) => (row.key === key ? { ...row, state: "sending" } : row));
  emit();
  try {
    const result = await (senderOverride ?? defaultSender)(args.payload);
    pending = pending.filter((row) => row.key !== key);
    const list = readSent().filter((row) => !(row.messageID === args.messageID && row.emoji === args.emoji));
    list.push({ messageID: args.messageID, emoji: args.emoji, gmailMessageID: result.gmailMessageID, sentAt: Date.now() });
    sent = list.slice(-SENT_CACHE_CAP);
    writeSent();
    emit();
    args.onSent?.();
  } catch (error) {
    pending = pending.filter((row) => row.key !== key);
    emit();
    const reason = error instanceof Error && error.message ? ` ${error.message}` : "";
    pushActionToast({
      verb: `Couldn't send ${args.emoji} reaction.${reason}`,
      undoable: false,
      tone: "error",
      action: { label: "Retry", run: () => void reactToMessage({ ...args }) },
    });
  }
}

/** Tests: swap the sender, shorten the undo window, and clear state. */
export function resetReactionsForTest(options: { sender?: ReactionSender; undoMs?: number } = {}) {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  pending = [];
  sent = [];
  senderOverride = options.sender ?? (async () => ({ gmailMessageID: "mock", demo: true }));
  undoMs = options.undoMs ?? REACTION_UNDO_MS;
  emit();
}
