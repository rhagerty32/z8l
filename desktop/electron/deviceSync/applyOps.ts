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
  /** Current mailbox of a conversation, when the caller can provide it. */
  mailboxOf?(conversationId: string): string | null;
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

/**
 * Apply ops and resolve with the ones that actually landed, so the caller
 * can claim only those in the op-log (apply-then-claim). A failed apply
 * stays unclaimed and is retried on redelivery/reconnect.
 */
export function createRemoteOpApplier(deps: {
  mutations: MailMutations;
  onRendererOps(ops: SyncOp[]): void;
  log?(message: string): void;
}): (ops: SyncOp[]) => Promise<SyncOp[]> {
  const log = deps.log ?? ((m: string) => console.log(`[z8l] device-sync: ${m}`));
  // Threads this applier already trashed: a second remote trash must be a
  // no-op, because syncWorker.trash on a trashed thread is delete-forever.
  const trashedHere = new Set<string>();
  return async (ops) => {
    const forRenderer: SyncOp[] = [];
    const applied: SyncOp[] = [];
    for (const op of ops) {
      if (op.type === "waiting" || op.type === "draft-edit" || op.type === "settings") {
        forRenderer.push(op);
        continue;
      }
      const conversationId = deps.mutations.conversationIdForThread(op.target);
      if (!conversationId) {
        // Thread not in the local cache: do not claim it. It stays
        // unclaimed and re-applies once the thread is cached; Gmail
        // state also reconciles on next sync.
        forRenderer.push(op);
        continue;
      }
      const m = deps.mutations;
      let succeeded = true;
      const run = async (fn: () => Promise<void>) => {
        // Enqueue (and thus the echo we guard against) happens synchronously
        // inside these calls, before their first await.
        try {
          await withRemoteApplyGuard(fn);
        } catch (error) {
          succeeded = false;
          log(`apply ${op.type} failed: ${error instanceof Error ? error.message : error}`);
        }
      };
      switch (op.type) {
        case "read":
          await run(() => m.markRead(conversationId));
          break;
        case "unread":
          await run(() => m.markUnread(conversationId));
          break;
        case "archive":
          await run(() =>
            op.payload.archived === false ? m.unarchive(conversationId) : m.archive(conversationId),
          );
          break;
        case "trash": {
          if (op.payload.trashed === false) {
            trashedHere.delete(conversationId);
            await run(() => m.untrash(conversationId));
          } else if (trashedHere.has(conversationId) || m.mailboxOf?.(conversationId) === "trash" || m.mailboxOf?.(conversationId) === "drafts") {
            // Already trashed (or a drafts thread, whose trash deletes
            // drafts): remote trash is idempotent, never delete-forever.
            succeeded = true;
          } else {
            await run(() => m.trash(conversationId));
            if (succeeded) trashedHere.add(conversationId);
          }
          break;
        }
        case "star":
          await run(() => m.setStarred(conversationId, true));
          break;
        case "unstar":
          await run(() => m.setStarred(conversationId, false));
          break;
        case "label-add":
        case "label-remove": {
          const labelId = typeof op.payload.labelId === "string" ? op.payload.labelId : "";
          if (!labelId) { succeeded = false; break; }
          await run(() =>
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
            succeeded = false;
            break;
          }
          const on = op.payload.on !== false;
          await run(() => m.setThreadUserLabels(conversationId, on ? [labelId] : [], on ? [] : [labelId]));
          break;
        }
        default:
          forRenderer.push(op);
          succeeded = false;
      }
      if (succeeded) applied.push(op);
    }
    if (forRenderer.length > 0) deps.onRendererOps(forRenderer);
    // Renderer ops (waiting/draft/settings) are handed off above; count
    // only those as applied, not uncached mail ops mixed into the batch.
    for (const op of forRenderer) {
      if (op.type === "waiting" || op.type === "draft-edit" || op.type === "settings") applied.push(op);
    }
    return applied;
  };
}
