import {
  activeReviewedSends,
  cancelledNote,
  finishReviewEdit,
  listReviewedSends,
  patchReviewedSend,
  reviewBusy,
  setReviewBusy,
  setReviewNotice,
  settingsFor,
  workerReadIsStale,
  type ReviewedSend,
} from "./reviewWindow.ts";

/**
 * Banner and detail actions for a reviewed send. The store wires real dependencies; tests pass
 * fakes. Every action marks the send busy first, so the banner shows progress right away and a
 * worker read that started earlier cannot undo the click.
 */
export type ReviewActionDeps = {
  real: () => boolean;
  patchScheduledMail?: (payload: { scheduleId: string; patch: Record<string, unknown> }) => Promise<unknown>;
  cancelScheduledMail?: (payload: { scheduleId: string; draftId?: string }) => Promise<unknown>;
  getScheduledMail?: (scheduleId: string) => Promise<Record<string, unknown> | null>;
  showNotification?: (payload: { title: string; body: string }) => Promise<unknown> | void;
  sendReviewerNote: (send: ReviewedSend, note: { subject: string; text: string }) => Promise<void>;
  removeScheduledSend: (messageId: string) => void;
};

function find(id: string): ReviewedSend | undefined {
  return listReviewedSends().find((item) => item.id === id);
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function createReviewActions(deps: ReviewActionDeps) {
  async function sendNow(id: string) {
    const send = find(id);
    if (!send || reviewBusy(id)) return;
    if (deps.real() && (!send.scheduleId || !deps.patchScheduledMail)) {
      // Nothing is on the worker yet, so there is nothing to release. Marking it sent here would
      // drop the email without sending it.
      patchReviewedSend(id, {
        state: "failed",
        error: "This send is not scheduled yet. Retry, then send it.",
      });
      return;
    }
    setReviewBusy(id, "send_now");
    patchReviewedSend(id, { state: "sending", error: undefined });
    try {
      if (deps.real() && send.scheduleId && deps.patchScheduledMail) {
        await deps.patchScheduledMail({ scheduleId: send.scheduleId, patch: { releaseNow: true, state: "scheduled" } });
      }
      patchReviewedSend(id, { state: "sent" });
      deps.removeScheduledSend(send.scheduledMessageId);
    } catch (error) {
      patchReviewedSend(id, { state: "failed", error: message(error, "Send failed.") });
    } finally {
      setReviewBusy(id, null);
    }
  }

  /** Stop the worker first, then tell reviewers in the background. */
  async function cancel(id: string) {
    const send = find(id);
    if (!send || reviewBusy(id)) return;
    setReviewBusy(id, "cancel");
    try {
      if (deps.real() && send.scheduleId && deps.cancelScheduledMail) {
        await deps.cancelScheduledMail({ scheduleId: send.scheduleId, draftId: send.draftId });
      }
    } catch (error) {
      setReviewBusy(id, null);
      patchReviewedSend(id, { error: message(error, "Could not cancel. The email may still send.") });
      setReviewNotice("Could not cancel the scheduled send. Try again.");
      return;
    }
    patchReviewedSend(id, { state: "cancelled", error: undefined });
    deps.removeScheduledSend(send.scheduledMessageId);
    finishReviewEdit();
    setReviewBusy(id, null);
    if (send.previewThreadIds.length > 0) {
      void deps.sendReviewerNote(send, cancelledNote(send.subject, send.version, "cancelled")).catch(() => undefined);
    }
  }

  async function toggleHold(id: string) {
    const send = find(id);
    if (!send || reviewBusy(id)) return;
    const next = send.state === "on_hold" ? "pending_review" : "on_hold";
    setReviewBusy(id, next === "on_hold" ? "hold" : "release");
    patchReviewedSend(id, {
      state: next,
      events: [
        ...send.events,
        { type: next === "on_hold" ? "hold" : "release", by: send.accountId, at: new Date().toISOString() },
      ],
    });
    try {
      if (deps.real() && send.scheduleId && deps.patchScheduledMail) {
        await deps.patchScheduledMail({
          scheduleId: send.scheduleId,
          patch: { state: next === "on_hold" ? "on_hold" : "scheduled" },
        });
      }
    } catch (error) {
      // The worker still has the old state. Put the banner back so it does not lie.
      patchReviewedSend(id, { state: send.state, events: send.events, error: message(error, "Could not update the hold.") });
      setReviewNotice(next === "on_hold" ? "Could not hold the send. It is still scheduled." : "Could not release the hold.");
    } finally {
      setReviewBusy(id, null);
    }
  }

  async function syncFromWorker() {
    if (!deps.getScheduledMail || !deps.real()) return;
    for (const before of activeReviewedSends()) {
      if (!before.scheduleId || reviewBusy(before.id)) continue;
      let record: Record<string, unknown> | null;
      try {
        record = await deps.getScheduledMail(before.scheduleId);
      } catch {
        continue;
      }
      const current = find(before.id);
      if (workerReadIsStale(before, current, reviewBusy(before.id)) || !current) continue;
      if (!record) {
        patchReviewedSend(current.id, { state: "sent" });
        deps.removeScheduledSend(current.scheduledMessageId);
        continue;
      }
      if (record.state === "failed") {
        // The worker kept the record instead of deleting it silently. Show
        // the failure; the draft is still in Gmail for a retry.
        const failure = record.failure as { reason?: unknown } | undefined;
        patchReviewedSend(current.id, {
          state: "failed",
          error: `Scheduled send failed (${typeof failure?.reason === "string" ? failure.reason : "send_failed"}). The draft is still in Gmail Drafts.`,
        });
        continue;
      }
      const votes = Array.isArray(record.sendEarlyVotes) ? record.sendEarlyVotes.map(String) : [];
      const events = [...current.events];
      for (const vote of votes) {
        if (!events.some((event) => event.type === "send_early_vote" && event.by === vote)) {
          events.push({ type: "send_early_vote", by: vote, at: new Date().toISOString() });
        }
      }
      const state = record.state === "on_hold" ? "on_hold" : current.state === "on_hold" ? "pending_review" : current.state;
      const sendAt = typeof record.sendAt === "number" ? new Date(record.sendAt).toISOString() : current.sendAt;
      const previousVotes = current.seenVoteCount ?? 0;
      patchReviewedSend(current.id, {
        events,
        state,
        sendAt,
        quietDeferred: Boolean(record.quietDeferred),
        seenVoteCount: votes.length,
      });
      const settings = settingsFor(current.accountId);
      const total = Array.isArray(record.reviewerEmails) ? record.reviewerEmails.length : current.reviewerEmails.length;
      const shouldNotify = settings.notifyOnVotes || votes.length >= total;
      if (shouldNotify && votes.length > previousVotes && deps.showNotification) {
        void deps.showNotification({
          title: votes.length >= current.reviewerEmails.length ? "Review approved" : "Send early vote",
          body: `${votes.length} of ${current.reviewerEmails.length} voted send early.`,
        });
      }
    }
  }

  return { sendNow, cancel, toggleHold, syncFromWorker };
}
