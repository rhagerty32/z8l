import { useEffect, useState } from "react";
import { actions, type AppState } from "../store";
import { ShortcutKeys } from "./ShortcutHint";
import { eventMatchesShortcut, isRecordingShortcut, isTypingTarget, type ShortcutBinding } from "../shortcuts";
import {
  activeReviewedSends,
  bannerCopy,
  closeReviewPrompts,
  editPrefersRestart,
  openReviewCancelPrompt,
  remainingLabel,
  reviewerViews,
  settingsFor,
  useReviewSession,
  useReviewWindow,
  voteCount,
  type ReviewedSend,
} from "../reviewWindow";

const SEND_NOW: ShortcutBinding = { key: "enter", meta: true };
const EDIT: ShortcutBinding = { key: "e", meta: true };
const CANCEL: ShortcutBinding = { key: "backspace", meta: true };
const HOLD: ShortcutBinding = { key: "h" };

export function ReviewBanner({ accountId }: { accountId: string }) {
  const data = useReviewWindow();
  const session = useReviewSession();
  const settings = data.settings.find((item) => item.accountId === accountId) ?? settingsFor(accountId);
  const now = Date.now();
  const send = activeReviewedSends().find((item) => !item.dismissedBanner && item.accountId === accountId);
  useReviewSync(Boolean(send) || data.sends.some((item) => item.state === "pending_review" || item.state === "on_hold"));
  if (!send && session.notice) {
    return (
      <div className="review-banner is-warn" role="status">
        <p>{session.notice}</p>
        <button type="button" onClick={() => actions().dismissReviewNotice()}>
          Dismiss
        </button>
      </div>
    );
  }
  if (!send) return null;
  const copy = bannerCopy(send, now, settings.timeZone);
  return (
    <div className={`review-banner is-${copy.tone}`} role="status">
      <p>{copy.text}</p>
      <div className="review-banner-actions">
        <button type="button" onClick={() => actions().reviewSendNow(send.id)}>
          Send now
          <ShortcutKeys binding={SEND_NOW} />
        </button>
        <button type="button" onClick={() => actions().reviewBeginEdit(send.id)}>
          Edit
          <ShortcutKeys binding={EDIT} />
        </button>
        <button type="button" onClick={() => openReviewCancelPrompt(send.id)}>
          Cancel
          <ShortcutKeys binding={CANCEL} />
        </button>
        <button type="button" onClick={() => actions().dismissReviewBanner(send.id)}>
          Dismiss
        </button>
      </div>
      {session.cancelSendId === send.id ? <CancelConfirm sendId={send.id} /> : null}
    </div>
  );
}

export function ReviewDetail({ state, conversationId }: { state: Pick<AppState, "account" | "settingsOpen">; conversationId: string }) {
  const data = useReviewWindow();
  const session = useReviewSession();
  const send = data.sends.find(
    (item) => item.conversationId === conversationId && item.state !== "sent" && item.state !== "cancelled",
  );
  const accountId = state.account?.email ?? "";
  const settings = data.settings.find((item) => item.accountId === accountId) ?? settingsFor(accountId);
  useEffect(() => {
    if (!send) return;
    const onKey = (event: KeyboardEvent) => {
      if (isRecordingShortcut() || state.settingsOpen) return;
      if (isTypingTarget(event.target) && event.key.toLowerCase() !== "enter") return;
      if (eventMatchesShortcut(event, "send") && !isTypingTarget(event.target)) {
        event.preventDefault();
        actions().reviewSendNow(send.id);
        return;
      }
      if (eventMatchesShortcut(event, "send") && isTypingTarget(event.target)) return;
      if (event.key === "e" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
        if (isTypingTarget(event.target)) return;
        event.preventDefault();
        actions().reviewBeginEdit(send.id);
        return;
      }
      if (event.key === "Backspace" && (event.metaKey || event.ctrlKey) && !isTypingTarget(event.target)) {
        event.preventDefault();
        openReviewCancelPrompt(send.id);
        return;
      }
      if ((event.key === "h" || event.key === "H") && !event.metaKey && !event.ctrlKey && !event.altKey && !isTypingTarget(event.target)) {
        event.preventDefault();
        actions().reviewToggleHold(send.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [send?.id, state.settingsOpen]);

  if (!send) return null;
  const copy = bannerCopy(send, Date.now(), settings.timeZone);
  const views = reviewerViews(send);
  const counts = voteCount(send);
  return (
    <div className={`review-detail is-${copy.tone}`}>
      <p>{copy.text}</p>
      <p className="review-line">
        {counts.votes} of {counts.total} voted send early
        {send.sendAt ? ` · ${remainingLabel(send.sendAt, Date.now())}` : " · until approved"}
      </p>
      <ul className="review-status-list">
        {views.map((view) => (
          <li key={view.email}>
            <span>{view.email}</span>
            <span>{view.status}</span>
            {view.status === "Pending" || view.status === "Voted send early" ? (
              <button type="button" onClick={() => actions().reviewRemoveReviewer(send.id, view.email)}>
                Remove
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <ConcernList send={send} />
      <div className="review-banner-actions">
        <button type="button" onClick={() => actions().reviewSendNow(send.id)}>
          Send now
          <ShortcutKeys binding={SEND_NOW} />
        </button>
        <button type="button" onClick={() => actions().reviewBeginEdit(send.id)}>
          Edit
          <ShortcutKeys binding={EDIT} />
        </button>
        <button type="button" onClick={() => openReviewCancelPrompt(send.id)}>
          Cancel
          <ShortcutKeys binding={CANCEL} />
        </button>
        <button type="button" onClick={() => actions().reviewToggleHold(send.id)}>
          {send.state === "on_hold" ? "Release hold" : "Hold"}
          <ShortcutKeys binding={HOLD} />
        </button>
        {send.state === "failed" ? (
          <button type="button" onClick={() => actions().reviewRetry(send.id)}>
            Retry
          </button>
        ) : null}
      </div>
      {session.cancelSendId === send.id ? <CancelConfirm sendId={send.id} /> : null}
      {session.editSendId === send.id ? <EditChoice send={send} /> : null}
    </div>
  );
}

function ConcernList({ send }: { send: ReviewedSend }) {
  const concerns = send.events.filter((event) => event.type === "concern");
  if (!concerns.length) return null;
  return (
    <ul className="review-concerns">
      {concerns.map((event) => (
        <li key={event.messageId ?? `${event.by}-${event.at}`}>
          <strong>{event.by}</strong>
          <span>Concern</span>
        </li>
      ))}
    </ul>
  );
}

function CancelConfirm({ sendId }: { sendId: string }) {
  return (
    <div className="review-confirm" role="dialog" aria-label="Cancel scheduled send">
      <p>Cancel this send?</p>
      <button
        type="button"
        autoFocus
        onClick={() => {
          closeReviewPrompts();
          actions().reviewCancel(sendId);
        }}
      >
        Cancel send
        <ShortcutKeys binding={{ key: "enter" }} />
      </button>
      <button type="button" onClick={() => closeReviewPrompts()}>
        Keep
        <ShortcutKeys binding={{ key: "escape" }} />
      </button>
    </div>
  );
}

function EditChoice({ send }: { send: ReviewedSend }) {
  const restart = editPrefersRestart(send);
  return (
    <div className="review-confirm" role="dialog" aria-label="Save edited review">
      <p>{restart ? "A concern is open. Send an updated preview and restart the timer?" : "Save this edit."}</p>
      <button type="button" autoFocus={restart} onClick={() => actions().reviewCommitEdit(send.id, "restart")}>
        Send updated preview and restart timer
        <ShortcutKeys binding={{ key: "1" }} />
      </button>
      <button type="button" autoFocus={!restart} onClick={() => actions().reviewCommitEdit(send.id, "keep")}>
        Keep original time, no new preview
        <ShortcutKeys binding={{ key: "2" }} />
      </button>
      <button type="button" onClick={() => closeReviewPrompts()}>
        Back
        <ShortcutKeys binding={{ key: "escape" }} />
      </button>
    </div>
  );
}

function useReviewSync(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const tick = () => actions().syncReviewedSends();
    tick();
    const timer = window.setInterval(tick, 20_000);
    return () => window.clearInterval(timer);
  }, [active]);
}

export function ReviewBadge({ messageId }: { messageId: string }) {
  const data = useReviewWindow();
  const send = data.sends.find((item) => item.scheduledMessageId === messageId);
  if (!send || send.state === "sent" || send.state === "cancelled") return null;
  const { votes, total } = voteCount(send);
  const hold = send.state === "on_hold" ? "Hold" : `${votes} of ${total} voted send early`;
  return <span className="review-badge">Review · {hold}</span>;
}

export function ReviewConfirmScreen() {
  const [done, setDone] = useState(false);
  return (
    <div className="review-confirm-page">
      <main>
        <p className="kicker">Review</p>
        <h1>{done ? "Recorded" : "Send early: Q3 pricing update"}</h1>
        <p>{done ? "2 of 3 have voted." : "Confirm"}</p>
        {done ? (
          <p className="note">You can close this page. Opening the link did not vote.</p>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setDone(true);
            }}
          >
            <button type="submit" autoFocus>
              Confirm
            </button>
          </form>
        )}
        {done ? null : <p className="note">Opening this page does not vote. Press Enter to confirm.</p>}
      </main>
    </div>
  );
}
