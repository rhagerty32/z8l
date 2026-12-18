import type { ReviewNotice, ReviewNoticeAction } from "../reviewNotice";

export function ReviewNoticeCard({
  notice,
  onVote,
}: {
  notice: ReviewNotice;
  onVote: (id: ReviewNoticeAction["id"]) => void;
}) {
  return (
    <article className="review-notice">
      <header className="review-notice-head">
        <span className="review-notice-kicker">Review Window</span>
        {notice.lead ? <h3 className="review-notice-lead">{notice.lead}</h3> : null}
        {notice.detail ? <p className="review-notice-detail">{notice.detail}</p> : null}
      </header>
      {notice.rows.length ? (
        <dl className="review-notice-meta">
          {notice.rows.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {notice.body ? <blockquote className="review-notice-body">{notice.body}</blockquote> : null}
      {notice.actions.length ? (
        <div className="review-notice-actions">
          {notice.actions.map((action) => (
            <button
              key={action.id}
              type="button"
              className={action.id === "looks_good" ? "primary-chip" : "ghost-chip"}
              onClick={(event) => {
                event.stopPropagation();
                onVote(action.id);
              }}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
      {notice.note ? <p className="review-notice-note">{notice.note}.</p> : null}
    </article>
  );
}
