import { useEffect, useRef } from "react";
import { Icon } from "../icons";
import { formatShortcutLabel, getBinding } from "../shortcuts";
import { ShortcutKeys } from "./ShortcutHint";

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
  const prevHint = formatShortcutLabel(getBinding("findPrevious"));
  const nextHint = formatShortcutLabel(getBinding("findNext"));
  const closeHint = formatShortcutLabel(getBinding("cancel"));

  return (
    <div className={compact ? "thread-find-bar is-chrome" : "thread-find-bar"}>
      <span className="thread-find-kicker">Find</span>
      <span className="thread-find-mark" aria-hidden>
        <Icon name="search" size={13} />
      </span>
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
        placeholder={compact ? "in thread" : "Find in thread"}
        spellCheck={false}
        aria-label="Find in threads"
      />
      <span className="thread-find-count">{countLabel}</span>
      <button
        type="button"
        className="icon-btn thread-find-btn"
        title={prevHint ? `Find Previous (${prevHint})` : "Find Previous"}
        aria-label="Find previous"
        onClick={onPrevious}
        disabled={total === 0}
      >
        <Icon name="chevronUp" size={14} />
      </button>
      <button
        type="button"
        className="icon-btn thread-find-btn"
        title={nextHint ? `Find Next (${nextHint})` : "Find Next"}
        aria-label="Find next"
        onClick={onNext}
        disabled={total === 0}
      >
        <Icon name="chevronDown" size={14} />
      </button>
      <button
        type="button"
        className="icon-btn thread-find-btn"
        title={closeHint ? `Done (${closeHint})` : "Done"}
        aria-label="Close find"
        onClick={onClose}
      >
        <Icon name="close" size={14} />
      </button>
      {compact ? null : (
        <span className="thread-find-hints">
          <ShortcutKeys binding={getBinding("findNext")} />
          <ShortcutKeys binding={getBinding("cancel")} />
        </span>
      )}
    </div>
  );
}
