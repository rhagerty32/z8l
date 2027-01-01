import type { ReactNode } from "react";
import { BellOff, Forward, MessageSquare } from "lucide-react";
import { Icon } from "../icons";
import type { ThreadListRow } from "../threadListSettings";
import {
  ROW_VISIBLE_LANES,
  entryForm,
  entryId,
  itemVisible,
  laneHeight,
  type RowItemId,
  type RowLane,
  type ThreadRowLayout,
} from "../threadRowLayout";
import { LiveInviteChip } from "../invites/InviteChip";
import type { ConversationInvite } from "../types";

export type ThreadRowBodyProps = {
  tl: ThreadListRow;
  layout: ThreadRowLayout;
  wide: boolean;
  sender: ReactNode;
  /** Shown after the name when the sender item's form is name+email. */
  senderEmail?: string;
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
  /** Label chips, shown when the labels item's form is chips. */
  labels?: ReactNode;
  labelsCount?: number;
  /** Marks that ride with the labels item, such as the search Trash chip. */
  labelMarks?: ReactNode;
  avatar?: ReactNode;
  /** Draw the avatar even when the layout hides it. Used for a child thread. */
  showAvatar?: boolean;
  /** A mark before the lanes, such as the child-thread elbow. */
  mark?: ReactNode;
  more?: ReactNode;
  unread?: boolean;
  pinned?: boolean;
  /** Newest real message is yours — the ball is in their court. */
  sentLast?: boolean;
  muted?: boolean;
  todoOn?: boolean;
  /** To-do linger chip; takes the to-do ring item's place while it shows. */
  todoNode?: ReactNode;
  /**
   * The thread's calendar invite. Its time line takes the preview item's place and
   * its status pill sits with the labels, so row heights never change.
   */
  invite?: ConversationInvite;
};

/**
 * What goes inside a conversation row, laid out from Settings › Thread list ›
 * Customize. The list, Spaces, the settings preview and the editor preview all use
 * this, so a row looks the same everywhere. Non-empty lanes are always rendered
 * and reserved — every thread is the same height, whatever it carries; empty
 * lanes render nothing, so they cannot eat stack gaps the geometry never
 * budgeted. Truncation is CSS: a spacer splits the lane into left- and
 * right-aligned sides and its flexible gap collapses before either side
 * truncates; the sender is capped when it shares a lane, a subject sharing
 * with a preview reserves the preview a readable share, and marks shrink
 * before text disappears at narrow widths.
 */
export function ThreadRowBody(props: ThreadRowBodyProps) {
  const { tl, layout, wide } = props;
  const face = props.invite;
  const inviteWhen = face ? <LiveInviteChip invite={face} part="when" wide={wide} /> : null;
  const invitePill = face ? <LiveInviteChip invite={face} part="pill" /> : null;
  const previewVisible = itemVisible(layout, "preview");
  const labelsVisible = itemVisible(layout, "labels");
  const timeVisible = itemVisible(layout, "time");
  const nonEmpty = ROW_VISIBLE_LANES.filter((lane) => layout[lane].length > 0);
  const oneLine = nonEmpty.length <= 1;
  const firstLane: RowLane = nonEmpty[0] ?? "top";

  const renderItem = (entry: string, key: string): ReactNode => {
    const id = entryId(entry) as RowItemId;
    const form = entryForm(entry);
    switch (id) {
      case "spacer":
        return <span key={key} className="tl-spacer" aria-hidden="true" />;
      case "avatar":
        return (
          <span key={key} className="tl-avatar tl-avatar-inline">
            {props.avatar ?? <span className="tl-avatar-placeholder" aria-hidden="true" />}
          </span>
        );
      case "unreadDot":
        return <span key={key} className={props.unread ? "unread-dot tl-unread-dot" : "unread-dot tl-unread-dot is-off"} aria-hidden="true" />;
      case "sender":
        return (
          <span className="tl-sender" key={key}>
            <span className="tl-sender-text">{props.sender}</span>
            {form === "name+email" && props.senderEmail ? <span className="tl-sender-email">{props.senderEmail}</span> : null}
            {props.senderMarks}
          </span>
        );
      case "subject":
        return (
          <span
            key={key}
            className={["tl-subject", "conv-title", form === "wrap" ? "is-wrap" : "", props.subjectEmpty ? "is-empty" : ""]
              .filter(Boolean)
              .join(" ")}
          >
            {props.subject}
          </span>
        );
      case "preview": {
        if (inviteWhen) {
          return (
            <span key={key} className="tl-preview is-invite">
              {inviteWhen}
            </span>
          );
        }
        if (!props.hasPreview) return <span key={key} className="tl-preview is-empty" aria-hidden="true" />;
        return (
          <span key={key} className={form === "2" ? "tl-preview is-two" : "tl-preview"}>
            <span className="tl-preview-text conv-snippet">{props.preview}</span>
          </span>
        );
      }
      case "time":
        return (
          <span key={key} className="tl-time-wrap">
            {!labelsVisible && invitePill ? invitePill : null}
            <span className={["tl-time", "conv-time", props.timeClassName ?? ""].filter(Boolean).join(" ")} title={props.timeTitle}>
              <span className="tl-time-text">{props.time}</span>
            </span>
            {props.more}
          </span>
        );
      case "labels": {
        const hasLabels =
          Boolean(props.labelMarks) ||
          Boolean(invitePill) ||
          (!previewVisible && Boolean(inviteWhen)) ||
          (form === "count" ? Boolean(props.labelsCount) : Boolean(props.labels));
        if (!hasLabels) return null;
        return (
          <span key={key} className="tl-labels-item">
            {props.labelMarks}
            {!previewVisible && inviteWhen ? inviteWhen : null}
            {form === "count" ? (
              props.labelsCount ? (
                <span className="conv-count" title={`${props.labelsCount} ${props.labelsCount === 1 ? "label" : "labels"}`}>
                  <Icon name="tag" size={11} />
                  {props.labelsCount}
                </span>
              ) : null
            ) : (
              props.labels
            )}
            {invitePill}
          </span>
        );
      }
      case "attachmentCount":
        if (props.attachCount <= 0) return null;
        return (
          <span key={key} className="tl-count-slot">
            {props.attachCount > 0 ? (
              <span
                className="conv-count"
                title={`${props.attachCount} ${props.attachCount === 1 ? "attachment" : "attachments"}`}
                aria-label={`${props.attachCount} ${props.attachCount === 1 ? "attachment" : "attachments"}`}
              >
                <Icon name="paperclip" size={11} />
                {props.attachCount}
              </span>
            ) : null}
          </span>
        );
      case "replyCount":
        if (props.messageCount <= 1) return null;
        return (
          <span key={key} className="tl-count-slot">
            {props.messageCount > 1 ? (
              <span className="conv-count" title={`${props.messageCount} messages`} aria-label={`${props.messageCount} messages`}>
                <MessageSquare size={11} strokeWidth={1.75} aria-hidden="true" />
                {props.messageCount}
              </span>
            ) : null}
          </span>
        );
      case "pinned":
        if (!props.pinned) return null;
        return (
          <span key={key} className="tl-mark-slot" title={props.pinned ? "Pinned" : undefined} aria-label={props.pinned ? "Pinned" : undefined}>
            {props.pinned ? <Icon name="pin" size={12} /> : null}
          </span>
        );
      case "sentLast":
        if (!props.sentLast) return null;
        return (
          <span key={key} className="tl-mark-slot is-sent-last" title="You sent the last message" aria-label="You sent the last message">
            <Forward size={12} strokeWidth={1.75} aria-hidden="true" />
          </span>
        );
      case "muted":
        if (!props.muted) return null;
        return (
          <span key={key} className="tl-mark-slot" title={props.muted ? "Muted" : undefined} aria-label={props.muted ? "Muted" : undefined}>
            {props.muted ? <BellOff size={12} strokeWidth={1.75} aria-hidden="true" /> : null}
          </span>
        );
      case "todoRing":
        if (!props.todoNode && !props.todoOn) return null;
        return (
          <span
            key={key}
            className={props.todoNode ? "tl-mark-slot is-todo is-linger" : "tl-mark-slot is-todo"}
            title={props.todoOn ? "To do" : undefined}
            aria-label={props.todoOn ? "To do" : undefined}
          >
            {props.todoNode ?? (props.todoOn ? <Icon name="todoCircleCheck" size={14} /> : null)}
          </span>
        );
    }
  };

  return (
    <div
      className={["tl-body", oneLine ? "is-one-line" : "", wide ? "is-wide" : "", face?.state === "canceled" ? "is-invite-canceled" : ""]
        .filter(Boolean)
        .join(" ")}
      data-tl-shape={nonEmpty.join("-") || "empty"}
    >
      {props.mark}
      <div className="tl-lines">
        {nonEmpty.map((lane) => {
          const entries = layout[lane];
          const height = laneHeight(layout, lane, tl.density);
          const tall = entries.some(
            (entry) => (entryId(entry) === "preview" && entryForm(entry) === "2") || (entryId(entry) === "subject" && entryForm(entry) === "wrap"),
          );
          const items: ReactNode[] = [];
          let lead = 0;
          if (lane === firstLane && props.showAvatar && props.avatar && !itemVisible(layout, "avatar")) {
            items.push(
              <span key="forced-avatar" className="tl-avatar tl-avatar-inline is-forced">
                {props.avatar}
              </span>,
            );
            lead = 1;
          }
          entries.forEach((entry, index) => items.push(renderItem(entry, `${lane}-${index}-${entry}`)));
          if (lane === firstLane && !timeVisible && props.more) {
            items.push(
              <span key="more" className="tl-time-wrap tl-more-wrap">
                {props.more}
              </span>,
            );
          }
          if (lane === firstLane && !previewVisible && !labelsVisible && inviteWhen) {
            items.push(
              <span key="invite-when" className="tl-preview is-invite">
                {inviteWhen}
              </span>,
            );
          }
          // The RSVP pill rides the labels, or the time when labels hide.
          // With both hidden it still has to land somewhere — the first
          // lane's end — or the invite status silently vanishes.
          if (lane === firstLane && !labelsVisible && !timeVisible && invitePill) {
            items.push(
              <span key="invite-pill" className="tl-labels-item tl-invite-fallback">
                {invitePill}
              </span>,
            );
          }
          // A spacer is an alignment split, not a fixed gap: items before it sit
          // left, items after it sit right, and the flexible space between them
          // collapses to nothing before either side truncates. Later spacers
          // stay flexible gaps inside the right side.
          const splitAt = entries.indexOf("spacer");
          const laneItems =
            splitAt < 0 ? (
              items
            ) : (
              <>
                <span className="tl-lane-side is-left">{items.slice(0, lead + splitAt)}</span>
                <span className="tl-spacer" aria-hidden="true" />
                <span className="tl-lane-side is-right">
                  {items.slice(lead + splitAt + 1)}
                </span>
              </>
            );
          const hasSender = entries.some((entry) => entryId(entry) === "sender");
          const hasSubject = entries.some((entry) => entryId(entry) === "subject");
          const hasPreviewText =
            entries.some((entry) => entryId(entry) === "preview") && (props.hasPreview || Boolean(inviteWhen));
          const headline = lane === "top" && entries.some((entry) => entryId(entry) === "subject" && entryForm(entry) === "wrap");
          return (
            <div
              key={lane}
              data-tl-lane={lane}
              className={[
                "tl-line",
                lane === "top" ? "is-top" : "",
                tall ? "is-tall" : "",
                headline ? "is-headline" : "",
                hasSender && hasSubject ? "has-sender-subject" : "",
                hasSubject && hasPreviewText ? "has-subject-preview" : "",
                hasSender && hasPreviewText ? "has-sender-preview" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              style={{ height }}
            >
              {laneItems}
            </div>
          );
        })}
      </div>
    </div>
  );
}
