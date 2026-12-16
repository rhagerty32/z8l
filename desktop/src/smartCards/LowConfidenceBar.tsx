import { Sparkles, X } from "lucide-react";

export function LowConfidenceBar({
  title,
  subtitle,
  onShowCard,
  onDismiss,
}: {
  title: string;
  subtitle: string;
  onShowCard?: () => void;
  onDismiss?: () => void;
}) {
  return (
    <div className="sc-fallback" role="status">
      <Sparkles size={14} strokeWidth={1.75} className="sc-fallback-icon" aria-hidden />
      <div className="sc-fallback-text">
        <p className="sc-fallback-title">{title}</p>
        <p className="sc-fallback-sub">{subtitle}</p>
      </div>
      <div className="sc-fallback-actions">
        <button type="button" className="sc-link-btn" onClick={onShowCard}>
          Show card
        </button>
        <button type="button" className="sc-icon-btn" aria-label="Dismiss" onClick={onDismiss}>
          <X size={14} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
}