import { useSyncExternalStore } from "react";
import { formatByteSize, osFileDragState, subscribeOsFileDrag } from "../localFileDrop";
import { useAppPick } from "../store";

/**
 * Window-wide feedback for a Finder drag that is not over the thread pane
 * (which shows its own split overlay) or a thread row (which highlights).
 * Dropping anywhere here attaches to the open draft/thread, or starts a
 * new message when nothing is open.
 */
export function OsFileDragOverlay() {
  const drag = useSyncExternalStore(subscribeOsFileDrag, osFileDragState, osFileDragState);
  const state = useAppPick(["composing", "selectedID", "settingsOpen"]);
  if (!drag.active || drag.overThread || drag.overRow) return null;
  const count = drag.preview.count;
  const countLabel = count === 1 ? "1 file" : `${count} files`;
  const sizeLabel = drag.preview.bytes > 0 ? ` · ${formatByteSize(drag.preview.bytes)}` : "";
  const title = state.settingsOpen
    ? "Close Settings to attach"
    : state.composing
      ? "Drop to attach to this message"
      : state.selectedID
        ? "Drop to attach to the open thread"
        : "Drop to start a new message";
  const note = state.settingsOpen
    ? "Files can't attach behind Settings."
    : "Or drop on a thread in the list. Nothing sends until you do.";
  return (
    <div className="os-file-drag-overlay" aria-hidden>
      <div className="os-file-drag-card">
        <span className="attach-drop-icon">
          <svg viewBox="0 0 24 24" width="22" height="22">
            <path d="M12 5v10M8 11l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M6 19h12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
        </span>
        <p className="attach-drop-title">{title}</p>
        <p className="attach-drop-note">{note}</p>
        {count > 0 ? (
          <span className="attach-drop-pill">
            {countLabel}
            {sizeLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}
