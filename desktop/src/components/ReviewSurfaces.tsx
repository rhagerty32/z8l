import { useEffect, useRef, useState } from "react";
import { Clock3, Info, Pause, TriangleAlert, X } from "lucide-react";
import { reviewBannerModel, runBannerAction } from "../reviewBanner";
import { actions, type AppState } from "../store";
import { eventMatchesShortcut, isRecordingShortcut, isTypingTarget } from "../shortcuts";
import {
  activeReviewedSends,
  bannerCopy,
  closeReviewPrompts,
  editPrefersRestart,
  openReviewCancelPrompt,
  reviewerViews,
  settingsFor,
  useReviewSession,
  useReviewWindow,
  voteCount,
  type ReviewedSend,
} from "../reviewWindow";


type BannerContent = { kind: "send"; send: ReviewedSend } | { kind: "notice"; text: string };

const BANNER_MOTION_MS = 220;

function bannerMotionMs(element: HTMLElement | null): number {
  if (!element) return BANNER_MOTION_MS;
  const value = window.getComputedStyle(element).transitionDuration.split(",")[0]?.trim() ?? "";
  const ms = value.endsWith("ms") ? parseFloat(value) : parseFloat(value) * 1000;
  return Number.isFinite(ms) ? ms : BANNER_MOTION_MS;
}

/**
 * The pending-review bar above the inbox. It sits in the layout, not over it: the slot animates
 * its row from 0fr to 1fr, so the list and thread slide down and back up instead of jumping.
 */
export function ReviewBanner({ accountId }: { accountId: string }) {
  const data = useReviewWindow();
  const session = useReviewSession();
  const settings = data.settings.find((item) => item.accountId === accountId) ?? settingsFor(accountId);
  const send = activeReviewedSends().find((item) => !item.dismissedBanner && item.accountId === accountId);
  useReviewSync(Boolean(send) || data.sends.some((item) => item.state === "pending_review" || item.state === "on_hold"));
  const live: BannerContent | null = send
    ? { kind: "send", send }
    : session.notice
      ? { kind: "notice", text: session.notice }
      : null;

  // Keep the last content on screen while the row collapses, then drop it.
  const [shown, setShown] = useState<BannerContent | null>(live);
  const [open, setOpen] = useState(Boolean(live));
  const clip = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (live) {
      setShown(live);
      const frame = window.requestAnimationFrame(() => setOpen(true));
      return () => window.cancelAnimationFrame(frame);
    }
    setOpen(false);
    // Wait out the collapse the CSS actually runs (0s under reduced motion).
    const timer = window.setTimeout(() => setShown(null), bannerMotionMs(slot.current) + 60);
    return () => window.clearTimeout(timer);
  }, [live?.kind, live?.kind === "send" ? live.send : null, live?.kind === "notice" ? live.text : null]);

  // Collapsing must not strand focus inside a hidden bar.
  useEffect(() => {
    if (open || !clip.current) return;
    if (clip.current.contains(document.activeElement)) (document.activeElement as HTMLElement | null)?.blur();
  }, [open]);

  const content = live ?? shown;
  return (
    <div ref={slot} className={open ? "review-banner-slot is-open" : "review-banner-slot"} data-review-banner-slot="">
      <div className="review-banner-clip" ref={clip} inert={!open || undefined} aria-hidden={!open || undefined}>
        {content?.kind === "send" ? (
          <BannerBody send={content.send} timeZone={settings.timeZone} confirming={session.cancelSendId === content.send.id} />
        ) : content?.kind === "notice" ? (
          <div
            className="review-banner is-notice"
            role="status"
            onClick={() => actions().dismissReviewNotice()}
          >
            <span className="review-banner-mark" aria-hidden>
              <Info size={14} />
            </span>
            <p className="review-banner-copy">
              <span className="review-banner-detail">{content.text}</span>
            </p>
            <div className="review-banner-actions">
              <button
                type="button"
                className="ghost-chip rw-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  actions().dismissReviewNotice();
                }}
              >
                Dismiss
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

const bannerHandlers = {
  sendNow: (id: string) => actions().reviewSendNow(id),
  toggleHold: (id: string) => actions().reviewToggleHold(id),
  edit: (id: string) => actions().reviewBeginEdit(id),
  askCancel: (id: string) => openReviewCancelPrompt(id),
  retry: (id: string) => actions().reviewRetry(id),
  dismiss: (id: string) => actions().dismissReviewBanner(id),
};

function BannerBody({ send, timeZone, confirming }: { send: ReviewedSend; timeZone: string; confirming: boolean }) {
  const session = useReviewSession();
  const busy = session.busy[send.id] ?? null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!send.sendAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [send.sendAt]);
  const model = reviewBannerModel(send, now, timeZone, busy);
  if (confirming) return <CancelConfirm send={send} />;
  return (
    <div className={`review-banner is-${model.tone}`} role="region" aria-label="Pending review">
      <span className="review-banner-mark" aria-hidden>
        {send.state === "on_hold" ? <Pause size={14} /> : model.tone === "warn" ? <TriangleAlert size={14} /> : <Clock3 size={14} />}
      </span>
      <p className="review-banner-copy" aria-live="polite">
        <span className="review-banner-head">
          <span className="review-banner-kicker">{model.kicker}</span>
          <span className="review-banner-title">{model.title}</span>
        </span>
        <span className="review-banner-detail">{model.detail}</span>
      </p>
      {model.countdown ? (
        <span className="review-banner-countdown" role="timer" aria-label={model.countdownLabel ?? undefined}>
          {model.countdown}
        </span>
      ) : null}
      <div className="review-banner-actions">
        {model.actions.map((item) => (
          <button
            key={item.id}
            type="button"
            className={
              item.variant === "primary"
                ? "primary-chip rw-btn is-primary"
                : item.variant === "secondary"
                  ? "ghost-chip rw-btn is-secondary"
                  : item.variant === "icon"
                    ? "icon-btn rw-btn is-icon"
                    : "ghost-chip rw-btn"
            }
            data-banner-action={item.id}
            disabled={item.disabled}
            aria-busy={item.busy || undefined}
            aria-label={item.variant === "icon" ? "Hide this bar" : undefined}
            title={item.variant === "icon" ? "Hide this bar. The send stays scheduled." : undefined}
            onClick={() => runBannerAction(item.id, send.id, bannerHandlers)}
          >
            {item.busy ? <span className="review-banner-spinner" aria-hidden /> : null}
            {item.variant === "icon" ? <X size={14} aria-hidden /> : item.label}
          </button>
        ))}
      </div>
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
      if (isTypingTarget(event.target)) return;
      if (eventMatchesShortcut(event, "send")) {
        event.preventDefault();
        actions().reviewSendNow(send.id);
        return;
      }
      if (eventMatchesShortcut(event, "reviewEdit")) {
        if (isTypingTarget(event.target)) return;
        event.preventDefault();
        actions().reviewBeginEdit(send.id);
        return;
      }
      if (eventMatchesShortcut(event, "reviewCancel") && !isTypingTarget(event.target)) {
        event.preventDefault();
        openReviewCancelPrompt(send.id);
        return;
      }
      if (eventMatchesShortcut(event, "reviewToggleHold") && !isTypingTarget(event.target)) {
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
  return (
    <div className={`review-detail is-${copy.tone}`}>
      <p className="review-detail-summary">{copy.text}</p>
      <ul className="review-status-list">
        {views.map((view) => (
          <li key={view.email}>
            <span className="review-status-email">{view.email}</span>
            <span className="review-status-state">{view.status}</span>
            {view.status === "Pending" || view.status === "Voted send early" ? (
              <button type="button" className="ghost-chip" onClick={() => actions().reviewRemoveReviewer(send.id, view.email)}>
                Remove
              </button>
            ) : (
              <span />
            )}
          </li>
        ))}
      </ul>
      <ConcernList send={send} />
      <div className="review-detail-actions">
        <button type="button" className="primary-chip" onClick={() => actions().reviewSendNow(send.id)}>
          Send now
        </button>
        <button type="button" className="ghost-chip" onClick={() => actions().reviewBeginEdit(send.id)}>
          Edit
        </button>
        <button type="button" className="ghost-chip" onClick={() => actions().reviewToggleHold(send.id)}>
          {send.state === "on_hold" ? "Release hold" : "Hold"}
        </button>
        <button type="button" className="ghost-chip" onClick={() => openReviewCancelPrompt(send.id)}>
          Cancel
        </button>
        {send.state === "failed" ? (
          <button type="button" className="ghost-chip" onClick={() => actions().reviewRetry(send.id)}>
            Retry
          </button>
        ) : null}
      </div>
      {session.cancelSendId === send.id ? <DetailCancelConfirm sendId={send.id} /> : null}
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

function CancelConfirm({ send }: { send: ReviewedSend }) {
  return (
    <div
      className="review-banner is-warn is-confirm"
      role="alertdialog"
      aria-label="Cancel scheduled send"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeReviewPrompts();
        }
      }}
    >
      <span className="review-banner-mark" aria-hidden>
        <TriangleAlert size={14} />
      </span>
      <p className="review-banner-copy">
        <span className="review-banner-head">
          <span className="review-banner-title">Cancel “{send.subject.trim() || "(no subject)"}”?</span>
        </span>
        <span className="review-banner-detail">
          It won't send.{send.previewThreadIds.length ? " Reviewers get a short note saying so." : ""}
        </span>
      </p>
      <div className="review-banner-actions">
        <button type="button" className="ghost-chip rw-btn is-secondary" autoFocus onClick={() => closeReviewPrompts()}>
          Keep
        </button>
        <button
          type="button"
          className="primary-chip rw-btn is-danger"
          data-banner-action="confirm-cancel"
          onClick={() => {
            closeReviewPrompts();
            actions().reviewCancel(send.id);
          }}
        >
          Cancel send
        </button>
      </div>
    </div>
  );
}

function DetailCancelConfirm({ sendId }: { sendId: string }) {
  return (
    <div className="review-confirm" role="dialog" aria-label="Cancel scheduled send">
      <p>Cancel this send?</p>
      <div className="review-detail-actions">
        <button type="button" className="ghost-chip" onClick={() => closeReviewPrompts()}>
          Keep
        </button>
        <button
          type="button"
          className="primary-chip"
          autoFocus
          onClick={() => {
            closeReviewPrompts();
            actions().reviewCancel(sendId);
          }}
        >
          Cancel send
        </button>
      </div>
    </div>
  );
}

function EditChoice({ send }: { send: ReviewedSend }) {
  const restart = editPrefersRestart(send);
  return (
    <div className="review-confirm" role="dialog" aria-label="Save edited review">
      <p>{restart ? "A concern is open. Send an updated preview and restart the timer?" : "Save this edit."}</p>
      <div className="review-detail-actions">
        <button type="button" className="primary-chip" autoFocus={restart} onClick={() => actions().reviewCommitEdit(send.id, "restart")}>
          Send updated preview and restart timer
        </button>
        <button type="button" className="ghost-chip" autoFocus={!restart} onClick={() => actions().reviewCommitEdit(send.id, "keep")}>
          Keep original time, no new preview
        </button>
        <button type="button" className="ghost-chip" onClick={() => closeReviewPrompts()}>
          Back
        </button>
      </div>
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
        {done ? null : <p className="note">Opening this page does not vote.</p>}
      </main>
    </div>
  );
}
