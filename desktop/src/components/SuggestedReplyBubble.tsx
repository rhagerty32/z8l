import { Sparkles, X } from "lucide-react";
import { previewFromHTML } from "../replyDraft";

export function SuggestedReplyBubble({
  html,
  isLoading,
  onAccept,
  onDismiss,
}: {
  html: string | null;
  isLoading: boolean;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="suggested-reply">
      <div className="suggested-reply-col">
        <div className="suggested-reply-meta">
          <span>Suggested reply</span>
          <button type="button" className="sig-tiny" title="Dismiss suggestion" onClick={onDismiss}>
            <X size={11} strokeWidth={2.5} aria-hidden />
          </button>
        </div>
        {isLoading && !html ? (
          <div className="suggested-reply-card is-loading">
            <span className="suggested-reply-spinner" aria-hidden />
            Writing a reply…
          </div>
        ) : html ? (
          <button type="button" className="suggested-reply-card" onClick={onAccept}>
            {previewFromHTML(html)}
          </button>
        ) : null}
      </div>
      <Sparkles size={16} strokeWidth={1.75} className="suggested-reply-icon" aria-hidden />
    </div>
  );
}
