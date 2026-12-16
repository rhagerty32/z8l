type ForwardChild = {
  id: string;
  forwardParentID?: string;
  lastMessageAt: string;
};

/**
 * Newest subthread time, keyed by parent id.
 * The parent and its subthread stay together and sort by the newer of the two.
 */
export function forwardChildSortTimes(conversations: readonly ForwardChild[]): Map<string, number> {
  const times = new Map<string, number>();
  for (const child of conversations) {
    const parentID = child.forwardParentID;
    if (!parentID) continue;
    const at = Date.parse(child.lastMessageAt) || 0;
    if (!at) continue;
    const prev = times.get(parentID) ?? 0;
    if (at > prev) times.set(parentID, at);
  }
  return times;
}
