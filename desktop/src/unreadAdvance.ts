/**
 * Which thread to mark read when the open thread changes.
 * In Unread, the thread you are reading stays in the list until you leave it.
 * Everywhere else, opening a thread marks that thread read.
 */
export function readClearOnSelect(input: {
  inUnread: boolean;
  fromID: string | null;
  toID: string;
}): string | null {
  if (input.inUnread) {
    if (!input.fromID || input.fromID === input.toID) return null;
    return input.fromID;
  }
  return input.toID;
}

/** Threads to mark read when the sidebar list changes. */
export function readClearsOnNav(input: {
  fromUnread: boolean;
  toUnread: boolean;
  fromID: string | null;
  toID: string | null;
}): string[] {
  const ids: string[] = [];
  if (!input.toUnread && input.toID) ids.push(input.toID);
  if (input.fromUnread && !input.toUnread && input.fromID && input.fromID !== input.toID) {
    ids.push(input.fromID);
  }
  return ids;
}
