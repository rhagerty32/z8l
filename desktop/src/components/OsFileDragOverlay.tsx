import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  osFileDragState,
  setOsFileDropBlocked,
  subscribeOsFileDrag,
  type OsFileDragState,
} from "../localFileDrop";
import { useAppPick } from "../store";
import { DropArtwork, DropFilePill } from "./DropArtwork";

type Copy = { title: string; note: string; blocked: boolean };

/**
 * Headline + subtext that crossfade in place when the drop target morphs
 * (general -> thread row -> general), instead of swapping with a flicker.
 * The outgoing copy stays stacked in the same grid cell while it fades.
 */
function DropCopy({ copy }: { copy: Copy }) {
  const [shown, setShown] = useState<Copy>(copy);
  const [leaving, setLeaving] = useState<Copy | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (shown.title === copy.title && shown.note === copy.note) return;
    setLeaving(shown);
    setShown(copy);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setLeaving(null), 150);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copy.title, copy.note]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const layer = (item: Copy, cls: string) => (
    <span className={`drop-copy-layer ${cls}`} key={item.title + item.note}>
      <span className="attach-drop-title">{item.title}</span>
      <span className="attach-drop-note">{item.note}</span>
    </span>
  );
  return (
    <span className="drop-copy">
      {leaving ? layer(leaving, "is-out") : null}
      {layer(shown, leaving ? "is-in" : "")}
    </span>
  );
}

/**
 * Window-wide washed overlay for a Finder drag: the can-drop family.
 * General (drop anywhere), thread-row morph (names the thread while the row
 * itself rings and lifts above the wash), and can't-drop while Settings is
 * open. The thread/compose pane shows its own split overlay, so this one
 * steps aside there — except behind Settings, where nothing can take it.
 * Exit keeps the overlay mounted for a 120ms fade after the drag ends.
 */
export function OsFileDragOverlay() {
  const drag = useSyncExternalStore(subscribeOsFileDrag, osFileDragState, osFileDragState);
  const state = useAppPick(["composing", "selectedID", "settingsOpen"]);
  const blocked = state.settingsOpen;
  useEffect(() => {
    setOsFileDropBlocked(blocked);
    return () => setOsFileDropBlocked(false);
  }, [blocked]);

  const visible = drag.active && (blocked || !drag.overThread);
  // Snapshot the last visible frame so the exit fade keeps its copy/artwork
  // after the global drag state has already reset to idle.
  const [held, setHeld] = useState<{ drag: OsFileDragState; copy: Copy } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef<number | undefined>(undefined);

  const sender = drag.rowSender.trim();
  const copy: Copy = blocked
    ? {
        title: "Can't drop here",
        note: "Close Settings to attach this file to a message",
        blocked: true,
      }
    : drag.overRow
      ? {
          title: sender ? `Attach to ${sender}` : "Attach to this thread",
          note: "Opens the thread with the file in your reply. Nothing sends until you do.",
          blocked: false,
        }
      : state.composing
        ? {
            title: "Drop to attach to this message",
            note: "Or drop on a thread in the list. Nothing sends until you do.",
            blocked: false,
          }
        : state.selectedID
          ? {
              title: "Drop to attach to the open thread",
              note: "Or drop on a thread in the list. Nothing sends until you do.",
              blocked: false,
            }
          : {
              title: "Drop to start a new message",
              note: "Or drop on a thread in the list. Nothing sends until you do.",
              blocked: false,
            };

  useEffect(() => {
    if (visible) {
      window.clearTimeout(leaveTimer.current);
      setLeaving(false);
      setHeld({ drag, copy });
    } else if (held && drag.active) {
      // Moved into the thread pane: its split overlay takes over at once.
      setHeld(null);
      setLeaving(false);
    } else if (held) {
      setLeaving(true);
      window.clearTimeout(leaveTimer.current);
      leaveTimer.current = window.setTimeout(() => {
        setHeld(null);
        setLeaving(false);
      }, 130);
    }
    // copy is derived from drag/state each render; held tracks the frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, drag, state.composing, state.selectedID, blocked]);
  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  if (!visible && !held) return null;
  const shownDrag = visible ? drag : held!.drag;
  const shownCopy = visible ? copy : held!.copy;
  return (
    <div
      className={[
        "os-file-drag-overlay",
        shownCopy.blocked ? "is-blocked" : "",
        shownDrag.overRow && !shownCopy.blocked ? "is-row" : "",
        leaving ? "is-leaving" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-hidden
    >
      <div className="os-file-drag-stage">
        <DropArtwork badge={shownCopy.blocked ? "no" : "ok"} />
        <DropCopy copy={shownCopy} />
        <DropFilePill preview={shownDrag.preview} />
      </div>
    </div>
  );
}
