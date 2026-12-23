import type { ToastAction } from "./actionToast";
import type { WriteFailure, WriteFailureOp } from "./desktopApi";

const COPY: Record<WriteFailureOp, string> = {
  archive: "Couldn’t archive",
  unarchive: "Couldn’t move to Inbox",
  trash: "Couldn’t move to Trash",
  untrash: "Couldn’t restore from Trash",
  deleteDraft: "Couldn’t delete draft",
  markRead: "Couldn’t mark as read",
  markUnread: "Couldn’t mark as unread",
  setSpam: "Couldn’t mark as spam",
  labels: "Couldn’t apply labels",
  star: "Couldn’t star",
  unstar: "Couldn’t unstar",
  unspam: "Couldn’t mark as not spam",
  category: "Couldn’t change category",
  important: "Couldn’t mark as important",
  unimportant: "Couldn’t mark as not important",
};

/** The threads a failure covers: one, or every thread in a failed batch call. */
export function failedConversationIDs(failure: WriteFailure): string[] {
  const ids = failure.conversationIDs?.length ? failure.conversationIDs : [failure.conversationID];
  return [...new Set(ids)];
}

/**
 * The toast for a Gmail write that failed and was rolled back. One per op and thread, so repeats replace.
 * A batch that covered several threads gets one toast whose Retry re-runs the op on all of them.
 */
export function writeFailureToast(
  failure: WriteFailure,
  retry: (op: WriteFailureOp, conversationID: string) => void,
): { id: string; verb: string; undoable: false; tone: "error"; action: ToastAction } {
  const ids = failedConversationIDs(failure);
  const base = COPY[failure.op] ?? "Couldn’t save that change";
  return {
    id: ids.length > 1 ? `write-failed:${failure.op}:batch:${ids[0]}:${ids.length}` : `write-failed:${failure.op}:${failure.conversationID}`,
    verb: ids.length > 1 ? `${base} ${ids.length} threads` : base,
    undoable: false,
    tone: "error",
    action: {
      label: "Retry",
      run: () => {
        for (const id of ids) retry(failure.op, id);
      },
    },
  };
}
