import { useEffect, useRef } from "react";
import { Icon } from "../icons";

export function ThreadFindBar({
  query,
  currentIndex,
  total,
  onQuery,
  onNext,
  onPrevious,
  onClose,
  focusNonce,
  compact = false,
}: {
  query: string;
  currentIndex: number;
  total: number;
  onQuery: (value: string) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
  focusNonce: number;
  compact?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusNonce]);

  const trimmed = query.trim();
  const countLabel = !trimmed ? "" : total === 0 ? "No results" : `${currentIndex + 1} of ${total}`;

  return (
    <div className={compact ? "thread-find-bar is-chrome" : "thread-find-bar"}>
      <Icon name="search" size={14} />
      <input
        ref={input}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (e.shiftKey) onPrevious();
            else onNext();
          }
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        placeholder={compact ? "Find" : "Find in thread"}
        spellCheck={false}
        aria-label="Find in threads"
      />
      <span className="thread-find-count">{countLabel}</span>
      <button type="button" className="icon-btn" title="Find Previous" onClick={onPrevious} disabled={total === 0}>
        <Icon name="chevronUp" size={14} />
      </button>
      <button type="button" className="icon-btn" title="Find Next" onClick={onNext} disabled={total === 0}>
        <Icon name="chevronDown" size={14} />
      </button>
      <button type="button" className="icon-btn" title="Done" onClick={onClose}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
