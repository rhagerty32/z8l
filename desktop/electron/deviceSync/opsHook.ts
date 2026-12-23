import type { ArchiveIntent } from "../labelOutbox.js";
import type { OpType } from "./protocol.js";

/**
 * The bridge between mail mutations and the device-sync op-log.
 *
 * Every read/archive/trash/star/label mutation in the main process funnels
 * through LabelOutbox.enqueue (archive/unarchive directly; trash, labels,
 * read/unread, star via syncWorker.recordIntent). syncWorker passes an
 * onEnqueue callback that lands here, so one hook records them all —
 * including todo/snooze/mute, which are z8l/* Gmail labels and therefore
 * arrive as label deltas. Waiting-dismissed, drafts, and settings live in
 * the renderer (localStorage) and are not recorded yet; see service.ts.
 *
 * Remote ops applied through the same syncWorker mutation functions would
 * re-enqueue intents and echo back as new local ops, so the applier wraps
 * its calls in withRemoteApplyGuard. Enqueue happens synchronously inside
 * those calls (before their first await), so the guard only needs to cover
 * the synchronous entry.
 */

export type RecordedOp = {
  type: OpType;
  /** Gmail thread id. */
  target: string;
  payload: Record<string, unknown>;
};

type IntentObserver = (ops: RecordedOp[]) => void;

let observer: IntentObserver | null = null;
let remoteApplyDepth = 0;

export function registerIntentObserver(next: IntentObserver | null): void {
  observer = next;
}

export function withRemoteApplyGuard<T>(fn: () => T): T {
  remoteApplyDepth += 1;
  try {
    return fn();
  } finally {
    remoteApplyDepth -= 1;
  }
}

/** Map one outbox intent to zero or more sync ops. Spam has no op type. */
export function intentToOps(intent: ArchiveIntent): RecordedOp[] {
  const target = intent.threadID;
  switch (intent.kind) {
    case "archive":
      return [{ type: "archive", target, payload: { archived: true } }];
    case "unarchive":
      return [{ type: "archive", target, payload: { archived: false } }];
    case "trash":
      return [{ type: "trash", target, payload: { trashed: true } }];
    case "untrash":
      return [{ type: "trash", target, payload: { trashed: false } }];
    case "read":
      return [{ type: "read", target, payload: {} }];
    case "unread":
      return [{ type: "unread", target, payload: {} }];
    case "star":
      return [{ type: "star", target, payload: {} }];
    case "unstar":
      return [{ type: "unstar", target, payload: {} }];
    case "labels": {
      const ops: RecordedOp[] = [];
      for (const labelId of intent.add ?? []) {
        ops.push({ type: "label-add", target, payload: { labelId } });
      }
      for (const labelId of intent.remove ?? []) {
        ops.push({ type: "label-remove", target, payload: { labelId } });
      }
      return ops;
    }
    case "spam":
    case "unspam":
    case "category":
    case "important":
    case "unimportant":
      return [];
  }
}

export function notifyIntentEnqueued(intent: ArchiveIntent): void {
  if (!observer || remoteApplyDepth > 0) return;
  const ops = intentToOps(intent);
  if (ops.length === 0) return;
  try {
    observer(ops);
  } catch (error) {
    console.log("[z8l] device-sync op record failed:", error instanceof Error ? error.message : error);
  }
}
