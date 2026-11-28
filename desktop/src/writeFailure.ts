import type { ToastAction } from "./actionToast";
import type { WriteFailure, WriteFailureOp } from "./desktopApi";

const COPY: Record<WriteFailureOp, string> = {
  archive: "Couldn’t archive",
  unarchive: "Couldn’t move to Inbox",
  trash: "Couldn’t move to Trash",
  markRead: "Couldn’t mark as read",
  markUnread: "Couldn’t mark as unread",
  setSpam: "Couldn’t mark as spam",
  unspam: "Couldn’t mark as not spam",
};

/** The toast for a Gmail write that failed and was rolled back. One per op and thread, so repeats replace. */
export function writeFailureToast(
  failure: WriteFailure,
  retry: (op: WriteFailureOp, conversationID: string) => void,
): { id: string; verb: string; undoable: false; tone: "error"; action: ToastAction } {
  return {
    id: `write-failed:${failure.op}:${failure.conversationID}`,
    verb: COPY[failure.op] ?? "Couldn’t save that change",
    undoable: false,
    tone: "error",
    action: { label: "Retry", run: () => retry(failure.op, failure.conversationID) },
  };
}
