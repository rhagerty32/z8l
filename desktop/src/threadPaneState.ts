/**
 * Equality for the open thread pane's store slice.
 *
 * The pane used to subscribe to near-whole store (`useAppStable`): any sync
 * delta — a new message in some other thread, a label count, a list prefix —
 * re-rendered the 5,000-line Thread component and every bubble in it. The
 * pane only reads a picked set of keys, and for the big collections only the
 * open conversation, its forward children, and their messages / draft maps.
 * This module is the pure comparison behind that narrower subscription: two
 * snapshots are "the same" for the pane when everything it can actually show
 * is identical, even if the rest of the mailbox moved underneath it.
 */

export type ThreadPaneConversation = {
  id: string;
  forwardParentID?: string | null;
};

/** The open conversation plus its forward children, in mailbox order. */
export function relevantConversations<T extends ThreadPaneConversation>(
  conversations: readonly T[],
  conversationID: string,
): T[] {
  return conversations.filter(
    (item) => item.id === conversationID || item.forwardParentID === conversationID,
  );
}

export function sameArrayItems<T>(prev: readonly T[], next: readonly T[]): boolean {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let index = 0; index < prev.length; index += 1) {
    if (!Object.is(prev[index], next[index])) return false;
  }
  return true;
}

/** Same keys, identical values. For the narrowed people/messages records. */
export function sameRecordValues<T>(
  prev: Record<string, T>,
  next: Record<string, T>,
): boolean {
  if (prev === next) return true;
  const keys = Object.keys(prev);
  if (keys.length !== Object.keys(next).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(next, key) || !Object.is(prev[key], next[key])) return false;
  }
  return true;
}

function relevantThreadIDs(
  prev: readonly ThreadPaneConversation[],
  next: readonly ThreadPaneConversation[],
  conversationID: string,
): Set<string> {
  const ids = new Set<string>([conversationID]);
  for (const list of [prev, next]) {
    for (const item of list) {
      if (item.forwardParentID === conversationID) ids.add(item.id);
    }
  }
  return ids;
}

/**
 * Draft maps (reply addressing, attachments, pending labels) are keyed by the
 * open thread, a forward child, or a not-yet-sent forward draft
 * (`forward:<parent>:<sources>`). Entries for other threads must not
 * re-render this pane; entries for any of those keys must.
 */
function sameRelevantEntries<T>(
  prev: Record<string, T>,
  next: Record<string, T>,
  conversationID: string,
  ids: ReadonlySet<string>,
): boolean {
  if (prev === next) return true;
  const forwardPrefix = `forward:${conversationID}:`;
  const relevant = (key: string) => ids.has(key) || key.startsWith(forwardPrefix);
  for (const key of Object.keys(prev)) {
    if (!relevant(key)) continue;
    if (!Object.hasOwn(next, key) || !Object.is(prev[key], next[key])) return false;
  }
  for (const key of Object.keys(next)) {
    if (!relevant(key)) continue;
    if (!Object.hasOwn(prev, key)) return false;
  }
  return true;
}

export type ThreadPaneSnapshot = {
  conversations: readonly ThreadPaneConversation[];
  messages: Record<string, unknown>;
  replyToEmailsByThread: Record<string, unknown>;
  replyCcByThread: Record<string, unknown>;
  replyBccByThread: Record<string, unknown>;
  draftAttachmentsByThread: Record<string, unknown>;
  pendingLabelsByThread: Record<string, unknown>;
  settingsOpen?: boolean;
  account?: unknown;
  google?: unknown;
  [key: string]: unknown;
};

const RELEVANT_ENTRY_KEYS = new Set([
  "replyToEmailsByThread",
  "replyCcByThread",
  "replyBccByThread",
  "draftAttachmentsByThread",
  "pendingLabelsByThread",
]);

/**
 * True when `next` would render the open pane exactly as `prev` does.
 * While Settings is open the shell stays frozen on its snapshot (the old
 * `holdShellPickEqual` behavior): only account/google may move under it.
 */
export function threadPaneStateEqual(
  prev: ThreadPaneSnapshot,
  next: ThreadPaneSnapshot,
  conversationID: string,
): boolean {
  if (prev === next) return true;
  if (prev.settingsOpen && next.settingsOpen) {
    return Object.is(prev.account, next.account) && Object.is(prev.google, next.google);
  }
  const prevKeys = Object.keys(prev);
  if (prevKeys.length !== Object.keys(next).length) return false;
  const ids = relevantThreadIDs(prev.conversations, next.conversations, conversationID);
  for (const key of prevKeys) {
    if (!Object.hasOwn(next, key)) return false;
    if (key === "conversations") {
      if (
        !sameArrayItems(
          relevantConversations(prev.conversations, conversationID),
          relevantConversations(next.conversations, conversationID),
        )
      ) {
        return false;
      }
    } else if (key === "messages") {
      for (const id of ids) {
        if (!Object.is(prev.messages[id], next.messages[id])) return false;
      }
    } else if (RELEVANT_ENTRY_KEYS.has(key)) {
      const prevMap = prev[key] as Record<string, unknown>;
      const nextMap = next[key] as Record<string, unknown>;
      if (!sameRelevantEntries(prevMap, nextMap, conversationID, ids)) return false;
    } else if (!Object.is(prev[key], next[key])) {
      return false;
    }
  }
  return true;
}

/**
 * The narrowed state handed to bubbles and header children
 * (`stateForOpenThread`). It is rebuilt on every pane render; when the
 * narrowed collections hold the same entries as last time, keep the previous
 * object so memoized bubbles see a stable `state` prop.
 */
export function sameShownThreadState(
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
  conversationID?: string,
): boolean {
  if (prev === next) return true;
  const prevKeys = Object.keys(prev);
  if (prevKeys.length !== Object.keys(next).length) return false;
  for (const key of prevKeys) {
    if (!Object.hasOwn(next, key)) return false;
    const left = prev[key];
    const right = next[key];
    if (Object.is(left, right)) continue;
    if (
      conversationID &&
      RELEVANT_ENTRY_KEYS.has(key) &&
      left != null &&
      right != null &&
      typeof left === "object" &&
      typeof right === "object"
    ) {
      const ids = relevantThreadIDs(
        (prev.conversations as ThreadPaneConversation[]) ?? [],
        (next.conversations as ThreadPaneConversation[]) ?? [],
        conversationID,
      );
      if (
        !sameRelevantEntries(
          left as Record<string, unknown>,
          right as Record<string, unknown>,
          conversationID,
          ids,
        )
      ) {
        return false;
      }
    } else if (key === "conversations" && Array.isArray(left) && Array.isArray(right)) {
      if (!sameArrayItems(left, right)) return false;
    } else if (
      (key === "messages" || key === "people") &&
      left != null &&
      right != null &&
      typeof left === "object" &&
      typeof right === "object"
    ) {
      if (
        !sameRecordValues(
          left as Record<string, unknown>,
          right as Record<string, unknown>,
        )
      ) {
        return false;
      }
    } else {
      return false;
    }
  }
  return true;
}
