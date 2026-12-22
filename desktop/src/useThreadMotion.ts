import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { MotionRow, PresenceEntry } from "./threadMotion";
import { releaseAnchor, type ScrollAnchor } from "./threadMotionAnchor";
import { reducedMotion, threadMotionRuntime } from "./threadMotionLoader";
import type { PresentedItem } from "./threadDisplay";
import { sentMessageRenderKey } from "./pendingSendOverlay";
import type { Message } from "./types";

const MOTION_ROW_ATTR = "data-motion-row";

export type ThreadPresenceEntry = PresenceEntry<PresentedItem>;

function rowKey(item: PresentedItem) {
  return item.id;
}

function motionRowFor(item: PresentedItem, isOwn: (message: Message) => boolean): MotionRow {
  switch (item.kind) {
    case "message":
      return { id: item.id, kind: "message", messageIDs: [sentMessageRenderKey(item.message.id)], own: isOwn(item.message) };
    case "senderDigest":
      return {
        id: item.id,
        kind: "digest",
        messageIDs: item.messages.map((m) => sentMessageRenderKey(m.id)),
        own: item.messages.length > 0 && item.messages.every((m) => isOwn(m)),
      };
    case "branchCluster":
      return {
        id: item.id,
        kind: "cluster",
        messageIDs: item.cluster.runs.flatMap((run) => run.messageIDs),
        own: false,
      };
    case "date":
      return { id: item.id, kind: "date", messageIDs: [], own: false };
    default:
      return { id: item.id, kind: "event", messageIDs: [], own: false };
  }
}

export function motionSelector(key: string) {
  return `[${MOTION_ROW_ATTR}="${CSS.escape(key)}"]`;
}

export function useThreadMotion(args: {
  threadID: string;
  presented: PresentedItem[];
  scroller: RefObject<HTMLDivElement | null>;
  stickToBottom: RefObject<boolean>;
  findOpen: boolean;
  filesView: boolean;
  isOwn: (message: Message) => boolean;
  /** Row captured before this render. Holding it keeps a scroll-up in place. */
  readingAnchor: RefObject<{ key: string; offset: number } | null>;
}) {
  const { threadID, presented, scroller, stickToBottom, findOpen, filesView, isOwn, readingAnchor } = args;
  const liveEntries = presented.map((item) => ({ key: item.id, item, exiting: false }));
  const [presence, setPresence] = useState<{ threadID: string; entries: ThreadPresenceEntry[] }>(() => ({
    threadID,
    entries: liveEntries,
  }));
  const previous = useRef<{ threadID: string; rows: MotionRow[] } | null>(null);
  const [pill, setPill] = useState(0);
  const committed = useRef<{ threadID: string; presented: PresentedItem[]; filesView: boolean } | null>(null);

  // Reconcile during render so a removed row is still in the DOM on the commit that removed it.
  let entries = presence.entries;
  const rt = threadMotionRuntime();
  const reduced = reducedMotion();
  if (presence.threadID !== threadID) {
    entries = liveEntries;
    setPresence({ threadID, entries });
  } else {
    const live = presence.entries.filter((entry) => !entry.exiting);
    const sameList = live.length === presented.length && live.every((entry, i) => entry.item === presented[i]);
    if (!sameList) {
      const reconciled = !rt ? liveEntries : rt.reconcilePresence(presence.entries, presented, rowKey);
      const hasGhosts = reconciled.some((entry) => entry.exiting);
      entries = hasGhosts && (reduced || filesView) ? reconciled.filter((entry) => !entry.exiting) : reconciled;
      setPresence({ threadID, entries });
    }
  }

  const nextRows = presented.map((item) => motionRowFor(item, isOwn));
  const plan = rt?.decideThreadMotion({
    threadID,
    previousThreadID: previous.current?.threadID ?? null,
    previousRows: previous.current?.rows ?? null,
    nextRows,
    atBottom: stickToBottom.current,
    reducedMotion: reduced,
    filesView,
    findOpen,
  });

  useLayoutEffect(() => {
    const root = scroller.current;
    const last = committed.current;
    previous.current = { threadID, rows: nextRows };
    const early = Boolean(last && last.threadID === threadID && last.presented === presented && last.filesView === filesView);
    if (early) return;
    committed.current = { threadID, presented, filesView };
    if (!plan) return;
    // Older mail scrolled into view is already in place. Growing those rows in shoves the thread.
    const historyOnly = plan.earlierMessages.length > 0 && plan.appendedMessages.length === 0 && plan.leaving.length === 0;
    if (historyOnly) return;
    if (!root || !rt || !plan.animate) {
      // A bulk sync update does not animate. Drop a bottom hold so it cannot
      // pull a reader who already scrolled up.
      if (root && !stickToBottom.current) releaseAnchor(root);
      if (plan.showNewMessagePill) setPill((count) => count + plan.newMessageCount);
      return;
    }
    const find = (key: string) => root.querySelector<HTMLElement>(motionSelector(key));
    const rowsNow = [...root.querySelectorAll<HTMLElement>(`[${MOTION_ROW_ATTR}]`)];
    let anchor: ScrollAnchor;
    const saved = readingAnchor.current;
    // Re-read the flag. The reader may have scrolled up after this render decided to pin.
    if (plan.pinToBottom && stickToBottom.current) anchor = { kind: "bottom" };
    else if (saved) anchor = { kind: "element", key: saved.key, offset: saved.offset };
    else {
      const picked = rt.pickViewportAnchor(root, rowsNow, (el) => el.getAttribute(MOTION_ROW_ATTR));
      anchor = picked ? { kind: "element", key: picked.key, offset: picked.offset } : { kind: "none" };
    }
    // Leaving ghosts: collapse, then drop from presence.
    const ghosts = entries.filter((entry) => entry.exiting);
    for (const ghost of ghosts) {
      const el = find(ghost.key);
      if (!el) {
        setPresence((prev) => ({ ...prev, entries: rt.dropExiting(prev.entries, new Set([ghost.key])) }));
        continue;
      }
      const handle = rt.animateRowLeave(el);
      void handle.finished.then(() => {
        setPresence((prev) => ({ ...prev, entries: rt.dropExiting(prev.entries, new Set([ghost.key])) }));
      });
    }
    const animated = new Set<HTMLElement>();
    for (const id of plan.entering) {
      const el = find(id);
      if (!el) continue;
      animated.add(el);
      rt.animateRowEnter(el);
    }
    // A new message inside an existing digest or branch: its row key did not change, so animate
    // the bubble itself unless a row around it is already growing in.
    for (const id of plan.appendedMessages) {
      const bubble: HTMLElement | null = root.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
      if (!bubble) continue;
      let covered = false;
      for (let node: HTMLElement | null = bubble; node && node !== root; node = node.parentElement as HTMLElement | null) {
        if (animated.has(node)) covered = true;
      }
      if (covered) continue;
      animated.add(bubble);
      rt.animateRowEnter(bubble);
    }
    rt.holdAnchor(root, anchor, rt.THREAD_MOTION_MS + 40, find);
    if (plan.showNewMessagePill) setPill((count) => count + plan.newMessageCount);
  }, [threadID, presented, filesView, entries, scroller, readingAnchor, stickToBottom]);

  // Reaching the bottom clears the pill.
  useEffect(() => {
    const root = scroller.current;
    if (!root || pill === 0) return;
    const onScroll = () => {
      if (root.scrollHeight - root.clientHeight - root.scrollTop <= 40) setPill(0);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => root.removeEventListener("scroll", onScroll);
  }, [pill, scroller]);

  useEffect(() => {
    setPill(0);
  }, [threadID]);

  const jumpToLatest = useCallback(() => {
    const root = scroller.current;
    setPill(0);
    if (!root) return;
    stickToBottom.current = true;
    root.scrollTo({ top: root.scrollHeight, behavior: reducedMotion() ? "auto" : "smooth" });
  }, [scroller, stickToBottom]);

  const pillLabel = pill > 0 ? (rt?.newMessagePillLabel(pill) ?? "New message") : "";
  return { entries, pill, pillLabel, jumpToLatest };
}
