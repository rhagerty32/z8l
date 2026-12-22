import { withRemoteApplyGuard } from "./opsHook.js";
import type { SyncOp } from "./protocol.js";

/**
 * Route LWW-winning remote ops through the same syncWorker mutation
 * functions a local action uses, so cache, counts, Gmail writes, and the
 * label outbox all behave identically. The remote-apply guard stops those
 * calls from echoing back into the op-log as new local ops.
 *
 * waiting / draft-edit / settings state lives in the renderer, so those ops
 * (and any mail op whose thread is not in the local cache) are handed to
 * onRendererOps for a renderer refresh instead.
 */

export type MailMutations = {
  /** Gmail thread id -> local conversation id, when cached. */
  conversationIdForThread(threadId: string): string | null;
  /** Resolve a z8l/* system label id by name (todo/snooze ops without one). */
  systemLabelId(name: string): string | null;
  archive(conversationId: string): Promise<void>;
  unarchive(conversationId: string): Promise<void>;
  trash(conversationId: string): Promise<void>;
  untrash(conversationId: string): Promise<void>;
  markRead(conversationId: string): Promise<void>;
  markUnread(conversationId: string): Promise<void>;
  setStarred(conversationId: string, starred: boolean): Promise<void>;
  setThreadUserLabels(conversationId: string, add: string[], remove: string[]): Promise<void>;
};

export function createRemoteOpApplier(deps: {
  mutations: MailMutations;
  onRendererOps(ops: SyncOp[]): void;
  log?(message: string): void;
}): (ops: SyncOp[]) => void {
  const log = deps.log ?? ((m: string) => console.log(`[z8l] device-sync: ${m}`));
  return (ops) => {
    const forRenderer: SyncOp[] = [];
    for (const op of ops) {
      if (op.type === "waiting" || op.type === "draft-edit" || op.type === "settings") {
        forRenderer.push(op);
        continue;
      }
      const conversationId = deps.mutations.conversationIdForThread(op.target);
      if (!conversationId) {
        // Thread not in the local cache; Gmail state reconciles on next sync.
        forRenderer.push(op);
        continue;
      }
      const m = deps.mutations;
      const run = (fn: () => Promise<void>) => {
        // Enqueue (and thus the echo we guard against) happens synchronously
        // inside these calls, before their first await.
        const promise = withRemoteApplyGuard(fn);
        promise.catch((error) =>
          log(`apply ${op.type} failed: ${error instanceof Error ? error.message : error}`),
        );
      };
      switch (op.type) {
        case "read":
          run(() => m.markRead(conversationId));
          break;
        case "unread":
          run(() => m.markUnread(conversationId));
          break;
        case "archive":
          run(() =>
            op.payload.archived === false ? m.unarchive(conversationId) : m.archive(conversationId),
          );
          break;
        case "trash":
          run(() =>
            op.payload.trashed === false ? m.untrash(conversationId) : m.trash(conversationId),
          );
          break;
        case "star":
          run(() => m.setStarred(conversationId, true));
          break;
        case "unstar":
          run(() => m.setStarred(conversationId, false));
          break;
        case "label-add":
        case "label-remove": {
          const labelId = typeof op.payload.labelId === "string" ? op.payload.labelId : "";
          if (!labelId) break;
          run(() =>
            m.setThreadUserLabels(
              conversationId,
              op.type === "label-add" ? [labelId] : [],
              op.type === "label-remove" ? [labelId] : [],
            ),
          );
          break;
        }
        case "todo":
        case "snooze": {
          const labelId =
            typeof op.payload.labelId === "string" && op.payload.labelId
              ? op.payload.labelId
              : deps.mutations.systemLabelId(op.type === "todo" ? "z8l/To do" : "z8l/Snoozed");
          if (!labelId) {
            forRenderer.push(op);
            break;
          }
          const on = op.payload.on !== false;
          run(() => m.setThreadUserLabels(conversationId, on ? [labelId] : [], on ? [] : [labelId]));
          break;
        }
        default:
          forRenderer.push(op);
      }
    }
    if (forRenderer.length > 0) deps.onRendererOps(forRenderer);
  };
}
