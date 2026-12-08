import { useEffect, useState } from "react";
import { reducedMotion } from "../threadMotionLoader";

const PILL_EXIT_MS = 160;

/**
 * Subtle "New message" pill at the bottom of the thread, shown when mail arrives while the reader
 * is scrolled up. It sits in a zero-height sticky anchor, so it never takes space in the thread.
 */
export function NewMessagePill({ count, label, onJump }: { count: number; label: string; onJump: () => void }) {
  const [shown, setShown] = useState(count);
  const [shownLabel, setShownLabel] = useState(label);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (count > 0) {
      setShown(count);
      setShownLabel(label);
      setLeaving(false);
      return;
    }
    if (shown === 0) return;
    setLeaving(true);
    const timer = window.setTimeout(
      () => {
        setShown(0);
        setLeaving(false);
      },
      reducedMotion() ? 0 : PILL_EXIT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [count, label, shown]);

  return (
    <div className="thread-new-anchor" aria-live="polite">
      {shown > 0 ? (
        <button
          type="button"
          className={leaving ? "thread-new-pill is-leaving" : "thread-new-pill"}
          onClick={onJump}
          tabIndex={leaving ? -1 : 0}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M6 2v7.5M2.75 6.5 6 9.75 9.25 6.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{shownLabel}</span>
        </button>
      ) : null}
    </div>
  );
}
