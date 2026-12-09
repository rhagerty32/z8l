import { useEffect, type RefObject } from "react";

/** Find field for the attachment viewer. Enter jumps forward, Shift+Enter jumps back. */

export function AttachmentFindBar({
  query,
  index,
  total,
  onQuery,
  onNext,
  onPrevious,
  onClose,
  inputRef,
}: {
  query: string;
  index: number;
  total: number;
  onQuery: (value: string) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [inputRef]);

  const trimmed = query.trim();
  const count = !trimmed ? "" : total ? `${index + 1} of ${total.toLocaleString("en-US")}` : "No matches";

  return (
    <div className="attach-find" role="search" aria-label="Find in file">
      <input
        ref={inputRef}
        className="attach-find-input"
        type="text"
        value={query}
        placeholder="Find in file"
        aria-label="Find in file"
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => onQuery(event.target.value)}
      />
      <span className="attach-find-count" aria-live="polite">
        {count}
      </span>
      <button type="button" className="attach-find-btn" aria-label="Previous match" disabled={!total} onClick={onPrevious}>
        ‹
      </button>
      <button type="button" className="attach-find-btn" aria-label="Next match" disabled={!total} onClick={onNext}>
        ›
      </button>
      <button type="button" className="attach-find-btn" aria-label="Close find" onClick={onClose}>
        ×
      </button>
    </div>
  );
}
