import type { ReactNode } from "react";
import { MessageSquare } from "lucide-react";
import { Icon } from "../icons";
import { rowShape, type ThreadListRow } from "../threadListSettings";
import { LiveInviteChip } from "../invites/InviteChip";
import type { ConversationInvite } from "../types";

export type ThreadRowBodyProps = {
  tl: ThreadListRow;
  wide: boolean;
  sender: ReactNode;
  /** Fork icon, split slot and similar marks that trail the sender. */
  senderMarks?: ReactNode;
  subject: ReactNode;
  subjectEmpty?: boolean;
  preview: ReactNode;
  hasPreview: boolean;
  time: ReactNode;
  timeClassName?: string;
  timeTitle?: string;
  attachCount: number;
  messageCount: number;
  /** Label chips. Always shown when the thread has labels. */
  labels?: ReactNode;
  avatar?: ReactNode;
  /** Draw the avatar even when the list setting has faces off. Used for a child thread. */
  showAvatar?: boolean;
  /** A mark before the avatar, such as the child-thread elbow. */
  mark?: ReactNode;
  more?: ReactNode;
  /**
   * The thread's calendar invite. Its time line (mark + "Thu, Dec 10 · 2:00 PM") takes the preview
   * slot and its status pill sits with the counts, so row heights never change. With previews off
   * the time line moves next to the pill.
   */
  invite?: ConversationInvite;
};

function renderCounts({
  tl,
  attachCount,
  messageCount,
  labels,
  invite,
  pill,
}: Pick<ThreadRowBodyProps, "tl" | "attachCount" | "messageCount" | "labels"> & { invite?: ReactNode; pill?: ReactNode }): ReactNode {
  const attach = tl.attachmentCount && attachCount > 0;
  const replies = tl.replyCount && messageCount > 1;
  if (!attach && !replies && !labels && !invite && !pill) return null;
  return (
    <span className="tl-counts conv-glyphs">
      {invite}
      {labels}
      {attach ? (
        <span
          className="conv-count"
          title={`${attachCount} ${attachCount === 1 ? "attachment" : "attachments"}`}
          aria-label={`${attachCount} ${attachCount === 1 ? "attachment" : "attachments"}`}
        >
          <Icon name="paperclip" size={11} />
          {attachCount}
        </span>
      ) : null}
      {replies ? (
        <span className="conv-count" title={`${messageCount} messages`} aria-label={`${messageCount} messages`}>
          <MessageSquare size={11} strokeWidth={1.75} aria-hidden="true" />
          {messageCount}
        </span>
      ) : null}
      {pill}
    </span>
  );
}

/**
 * What goes inside a conversation row, laid out from Settings › Thread list. The list, the settings
 * preview and the preset cards all use this, so a row looks the same everywhere. Truncation is CSS:
 * the preview gives way first (and hides under 24 px), then the subject, then the sender.
 */
export function ThreadRowBody(props: ThreadRowBodyProps) {
  const { tl, wide } = props;
  const shape = rowShape(tl);
  const senderTop = tl.topLine === "sender";
  const other = tl.secondary === "hidden" ? null : senderTop ? "subject" : "sender";
  const face = props.invite;
  const invite = face ? <LiveInviteChip invite={face} part="when" wide={wide && senderTop} /> : null;
  const invitePill = face ? <LiveInviteChip invite={face} part="pill" /> : null;
  const previewOn = tl.preview > 0 && (props.hasPreview || Boolean(invite));

  const senderEl = (
    <span className="tl-sender" key="sender">
      <span className="tl-sender-text">{props.sender}</span>
      {props.senderMarks}
    </span>
  );
  const subjectEl = (top: boolean) => (
    <span
      key="subject"
      className={["tl-subject", "conv-title", top ? "is-top" : "", props.subjectEmpty ? "is-empty" : ""].filter(Boolean).join(" ")}
    >
      {props.subject}
    </span>
  );
  const timeEl = (inline: boolean) => (
    <span
      key="time"
      className={["tl-time", "conv-time", inline ? "is-inline" : "", props.timeClassName ?? ""].filter(Boolean).join(" ")}
      title={props.timeTitle}
    >
      {props.time}
    </span>
  );
  const previewEl = (lines: number) =>
    invite && previewOn ? (
      <span key="preview" className="tl-preview is-invite">
        {invite}
      </span>
    ) : previewOn ? (
      <span key="preview" className={lines === 2 ? "tl-preview is-two" : "tl-preview"}>
        <span className="tl-preview-text conv-snippet">{props.preview}</span>
      </span>
    ) : null;
  const field = (which: "sender" | "subject", top: boolean) => (which === "sender" ? senderEl : subjectEl(top));
  const counts = renderCounts({
    tl,
    attachCount: props.attachCount,
    messageCount: props.messageCount,
    labels: props.labels,
    invite: tl.preview === 0 ? invite : undefined,
    pill: invitePill,
  });
  const end = (withTime: boolean) => (
    <span className="tl-end conv-top-end" key="end">
      {props.more}
      {withTime ? timeEl(false) : null}
    </span>
  );
  const avatar = (tl.avatars || props.showAvatar) && props.avatar ? <span className="tl-avatar">{props.avatar}</span> : null;

  if (wide && senderTop) {
    // One row: sender column, then the other field and the preview, counts, and the time column.
    const twoLine = tl.preview === 2 && previewOn && !invite;
    const inner =
      other === "subject" && twoLine ? (
        <span className="tl-preview is-two">
          <span className="tl-preview-text conv-snippet">
            <span className="tl-subject conv-title is-inline">{props.subject}</span> {props.preview}
          </span>
        </span>
      ) : (
        <>
          {other === "subject" ? subjectEl(false) : null}
          {previewEl(twoLine ? 2 : 1)}
        </>
      );
    return (
      <div className={`tl-body is-wide is-one-line${face?.state === "canceled" ? " is-invite-canceled" : ""}`} data-tl-shape="wide-columns">
        {props.mark}
        {avatar}
        <div className="tl-wide-grid">
          <span className="tl-col-sender">{senderEl}</span>
          <span className="tl-line tl-col-body">{inner}</span>
          {counts ?? <span />}
          <span className="tl-col-time">{end(true)}</span>
        </div>
      </div>
    );
  }

  if (wide) {
    // Subject on top, then sender (· time) and a one-line preview.
    return (
      <div className={`tl-body is-wide${face?.state === "canceled" ? " is-invite-canceled" : ""}`} data-tl-shape="wide-subject">
        {props.mark}
        {avatar}
        <div className="tl-lines">
          <div className="tl-line is-top">
            {subjectEl(true)}
            {counts}
            {end(tl.time === "end" || other !== "sender")}
          </div>
          <div className="tl-line">
            {other === "sender" ? senderEl : null}
            {other === "sender" && tl.time === "inline" ? timeEl(true) : null}
            {previewEl(1)}
          </div>
        </div>
      </div>
    );
  }

  // Normal width.
  const previewOnTop = tl.secondary === "topLine" && tl.preview === 1;
  const secondBlockSingle =
    tl.secondary === "ownLine" || (tl.secondary === "withPreview" && tl.preview <= 1) || (tl.preview === 1 && !previewOnTop);
  const countsOnTop = shape.oneLine || !secondBlockSingle;
  const senderOn = senderTop || other === "sender";
  const timeInline = tl.time === "inline" && senderOn;
  const withTime = (el: ReactNode, isSender: boolean) =>
    isSender && timeInline ? [el, timeEl(true)] : el;

  const top: ReactNode[] = [withTime(field(tl.topLine, true), senderTop)];
  if (other && tl.secondary === "topLine") top.push(withTime(field(other, false), other === "sender"));
  if (previewOnTop) top.push(previewEl(1));
  if (countsOnTop) top.push(counts);
  top.push(end(!timeInline));

  const blocks: ReactNode[] = [];
  if (other && tl.secondary === "ownLine") {
    blocks.push(
      <div className="tl-line" key="own">
        {withTime(field(other, false), other === "sender")}
        {!countsOnTop && blocks.length === 0 ? counts : null}
      </div>,
    );
  }
  if (tl.secondary === "withPreview" && other) {
    if (tl.preview === 2 && previewOn && !invite) {
      blocks.push(
        <div className="tl-line is-preview-two" key="pv">
          <span className="tl-preview is-two">
            <span className="tl-preview-text conv-snippet">
              {other === "subject" ? <span className="tl-subject conv-title is-inline">{props.subject}</span> : props.sender}{" "}
              {props.preview}
            </span>
          </span>
        </div>,
      );
    } else {
      blocks.push(
        <div className="tl-line" key="pv">
          {withTime(field(other, false), other === "sender")}
          {tl.preview === 1 || invite ? previewEl(1) : null}
          {!countsOnTop ? counts : null}
        </div>,
      );
    }
  } else if (tl.preview > 0 && !previewOnTop) {
    blocks.push(
      <div className={tl.preview === 2 && !invite ? "tl-line is-preview-two" : "tl-line"} key="pv">
        {previewEl(tl.preview)}
        {!countsOnTop && blocks.length === 0 ? counts : null}
      </div>,
    );
  }

  return (
    <div
      className={[shape.oneLine ? "tl-body is-one-line" : "tl-body", face?.state === "canceled" ? "is-invite-canceled" : ""].filter(Boolean).join(" ")}
      data-tl-shape={shape.oneLine ? "one-line" : `${shape.lines}-lines`}
    >
      {props.mark}
      {avatar}
      <div className="tl-lines">
        <div className={tl.topLine === "subject" ? "tl-line is-top is-headline" : "tl-line is-top"}>{top}</div>
        {blocks}
      </div>
    </div>
  );
}
