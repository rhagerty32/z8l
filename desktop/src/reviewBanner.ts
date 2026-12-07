import { formatClock, voteCount, type ReviewBusy, type ReviewedSend } from "./reviewWindow.ts";

/** What the pending-review bar shows and which buttons it offers. No React, so tests can read it. */
export type BannerActionId = "send_now" | "hold" | "release" | "edit" | "cancel" | "retry" | "dismiss";

export type BannerAction = {
  id: BannerActionId;
  label: string;
  variant: "primary" | "secondary" | "ghost" | "icon";
  disabled: boolean;
  busy: boolean;
};

export type BannerModel = {
  tone: "default" | "warn" | "hold";
  kicker: string;
  title: string;
  detail: string;
  countdown: string | null;
  countdownLabel: string | null;
  actions: BannerAction[];
};

/** "41:59" under an hour, "1h 12m" under a day and a half, then days. */
export function bannerCountdown(sendAt: string | null, now: number): string | null {
  if (!sendAt) return null;
  const at = Date.parse(sendAt);
  if (!Number.isFinite(at)) return null;
  const left = Math.max(0, Math.floor((at - now) / 1000));
  if (left < 3600) {
    const minutes = Math.floor(left / 60);
    return `${minutes}:${String(left % 60).padStart(2, "0")}`;
  }
  const hours = Math.floor(left / 3600);
  if (hours < 36) return `${hours}h ${Math.floor((left % 3600) / 60)}m`;
  return `${Math.round(hours / 24)}d`;
}

const BUSY_ACTION: Record<ReviewBusy, BannerActionId> = {
  send_now: "send_now",
  cancel: "cancel",
  hold: "hold",
  release: "release",
  retry: "retry",
};

export function reviewBannerModel(send: ReviewedSend, now: number, timeZone: string, busy: ReviewBusy | null): BannerModel {
  const title = send.subject.trim() || "(no subject)";
  const { votes, total } = voteCount(send);
  const concern = [...send.events].reverse().find((event) => event.type === "concern");
  const when = send.sendAt ? `Sends at ${formatClock(new Date(send.sendAt), timeZone)}` : "Sends when every reviewer votes";
  const voteLine = total ? `${votes} of ${total} voted send early` : "No reviewers";
  const sending = send.state === "sending" || busy === "send_now";
  const locked = sending || Boolean(busy);

  let tone: BannerModel["tone"] = "default";
  let kicker = "In review";
  let detail = `${when} · ${voteLine}${concern ? "" : " · no concerns"}`;
  if (concern) {
    tone = "warn";
    const who = concern.by.split("@")[0] || concern.by;
    detail = `${who} raised a concern · ${when} · ${voteLine}`;
  }
  if (send.state === "on_hold") {
    tone = "hold";
    kicker = "On hold";
    detail = `Won't send until you release it · ${voteLine}`;
  }
  if (send.state === "failed") {
    tone = "warn";
    kicker = "Didn't schedule";
    detail = send.error || "Retry when you're back online.";
  }
  if (sending) {
    kicker = "Sending";
    detail = "Sending now…";
  }
  if (busy === "cancel") detail = "Cancelling…";

  const action = (id: BannerActionId, label: string, variant: BannerAction["variant"]): BannerAction => ({
    id,
    label,
    variant,
    disabled: locked && id !== "dismiss",
    busy: busy ? BUSY_ACTION[busy] === id : sending && id === "send_now",
  });

  const actions: BannerAction[] = [];
  if (send.state === "failed") {
    actions.push(action("retry", "Retry", "primary"));
    if (send.scheduleId) actions.push(action("send_now", "Send now", "secondary"));
  } else if (send.state === "on_hold") {
    actions.push(action("release", "Release", "primary"));
    actions.push(action("send_now", "Send now", "secondary"));
  } else {
    actions.push(action("send_now", "Send now", "primary"));
    actions.push(action("hold", "Hold", "secondary"));
  }
  actions.push(action("edit", "Edit", "ghost"));
  actions.push(action("cancel", "Cancel", "ghost"));
  actions.push(action("dismiss", "Hide", "icon"));

  const showClock = send.state !== "on_hold" && send.state !== "failed" && !sending;
  const countdown = showClock ? bannerCountdown(send.sendAt, now) : null;
  return {
    tone,
    kicker,
    title,
    detail,
    countdown,
    countdownLabel: countdown ? `Time left: ${countdown}` : null,
    actions,
  };
}

export type BannerHandlers = {
  sendNow: (id: string) => void;
  toggleHold: (id: string) => void;
  edit: (id: string) => void;
  askCancel: (id: string) => void;
  retry: (id: string) => void;
  dismiss: (id: string) => void;
};

/** One place maps a button to its action, so a button can't silently do nothing. */
export function runBannerAction(id: BannerActionId, sendId: string, handlers: BannerHandlers) {
  switch (id) {
    case "send_now":
      return handlers.sendNow(sendId);
    case "hold":
    case "release":
      return handlers.toggleHold(sendId);
    case "edit":
      return handlers.edit(sendId);
    case "cancel":
      return handlers.askCancel(sendId);
    case "retry":
      return handlers.retry(sendId);
    case "dismiss":
      return handlers.dismiss(sendId);
  }
}
