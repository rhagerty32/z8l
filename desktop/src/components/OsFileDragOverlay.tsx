import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  osFileDragState,
  setOsFileDropBlocked,
  subscribeOsFileDrag,
  type OsFileDragState,
} from "../localFileDrop";
import { useAppPick } from "../store";
import { DropArtwork, DropFilePill } from "./DropArtwork";

type Copy = { title: string; note: string; blocked: boolean };
type CornerRadii = { tl: number; tr: number; br: number; bl: number };
type ClearRect = {
  left: number;
  top: number;
  width: number;
  height: number;
  radii: CornerRadii;
};

function cornerRadii(el: HTMLElement): CornerRadii {
  const style = getComputedStyle(el);
  const px = (value: string) => Number.parseFloat(value) || 0;
  return {
    tl: px(style.borderTopLeftRadius),
    tr: px(style.borderTopRightRadius),
    br: px(style.borderBottomRightRadius),
    bl: px(style.borderBottomLeftRadius),
  };
}
type ListRect = ClearRect & {
  /** Main left sidebar, cut out of the wash alongside the list. */
  sidebar: ClearRect | null;
  viewportWidth: number;
  viewportHeight: number;
};

function measureListRect(): ListRect | null {
  const list = document.querySelector<HTMLElement>(".list-pane");
  if (!list) return null;
  const rect = list.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  // The main sidebar stays undarkened while aiming at the list: it is
  // navigation the eye crosses, not part of the drop stage.
  const sidebarEl = document.querySelector<HTMLElement>(
    '[data-slot="sidebar-container"], [data-slot="sidebar-inner"]',
  );
  const side = sidebarEl?.getBoundingClientRect();
  let sidebar: ClearRect | null = null;
  if (side && side.width > 40 && side.height > 0 && side.right > 0 && side.left < rect.left) {
    // Clip at the list's left edge: overlapping even-odd holes would
    // re-fill the overlap (sidebar peek over the list).
    const right = Math.min(side.right, rect.left);
    if (right > side.left) {
      sidebar = {
        left: side.left,
        top: side.top,
        width: right - side.left,
        height: side.height,
        radii: cornerRadii(sidebarEl!),
      };
    }
  }
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    radii: cornerRadii(list),
    sidebar,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  };
}

function sameRect(a: ClearRect | null, b: ClearRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height &&
    a.radii.tl === b.radii.tl && a.radii.tr === b.radii.tr &&
    a.radii.br === b.radii.br && a.radii.bl === b.radii.bl
  );
}

function scrimClipPath(rect: ListRect, includeSidebar: boolean): string {
  // Rounded-rect holes with the pane's own corner radii: a square hole
  // left a dark squared notch in the gutter at each rounded corner.
  const hole = (r: ClearRect) => {
    const cap = Math.min(r.width, r.height) / 2;
    const tl = Math.min(r.radii.tl, cap);
    const tr = Math.min(r.radii.tr, cap);
    const br = Math.min(r.radii.br, cap);
    const bl = Math.min(r.radii.bl, cap);
    const x0 = r.left;
    const y0 = r.top;
    const x1 = r.left + r.width;
    const y1 = r.top + r.height;
    return [
      `M ${x0 + tl} ${y0}`,
      `H ${x1 - tr}`,
      `A ${tr} ${tr} 0 0 1 ${x1} ${y0 + tr}`,
      `V ${y1 - br}`,
      `A ${br} ${br} 0 0 1 ${x1 - br} ${y1}`,
      `H ${x0 + bl}`,
      `A ${bl} ${bl} 0 0 1 ${x0} ${y1 - bl}`,
      `V ${y0 + tl}`,
      `A ${tl} ${tl} 0 0 1 ${x0 + tl} ${y0}`,
      "Z",
    ].join(" ");
  };
  const holes = [hole(rect)];
  if (includeSidebar && rect.sidebar) holes.push(hole(rect.sidebar));
  return `path(evenodd, "M 0 0 H ${rect.viewportWidth} V ${rect.viewportHeight} H 0 Z ${holes.join(" ")}")`;
}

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
 * open. During can-drop the thread list is cut out of the wash and gets only
 * a faint tint, so every row stays readable while aiming for a target. The
 * thread/compose pane shows its own split overlay, so this one steps aside
 * there — except behind Settings, where nothing can take it.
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
  const [mounted, setMounted] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [listRect, setListRect] = useState<ListRect | null>(null);
  const leaveTimer = useRef<number | undefined>(undefined);

  useLayoutEffect(() => {
    if (!visible || blocked) return;
    const measure = () =>
      setListRect((prev) => {
        const next = measureListRect();
        if (
          prev && next &&
          prev.left === next.left && prev.top === next.top &&
          prev.width === next.width && prev.height === next.height &&
          sameRect(prev.sidebar, next.sidebar) &&
          prev.viewportWidth === next.viewportWidth &&
          prev.viewportHeight === next.viewportHeight
        ) return prev;
        return next;
      });
    measure();
    const list = document.querySelector<HTMLElement>(".list-pane");
    const observer = list && typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (list) observer?.observe(list);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [visible, blocked]);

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
      setMounted(true);
      setLeaving(false);
      setHeld({ drag, copy });
    } else if (held && drag.active) {
      // Moved into the thread pane: its split overlay takes over at once.
      // Stay mounted (idle) so returning to the list does not recreate layers.
      setLeaving(false);
    } else if (held) {
      setLeaving(true);
      window.clearTimeout(leaveTimer.current);
      leaveTimer.current = window.setTimeout(() => {
        // Keep the (invisible) overlay mounted: recreating the backdrop-blur
        // layer and artwork on every drag entry was the visible frame drop.
        setLeaving(false);
      }, 130);
    }
    // copy is derived from drag/state each render; held tracks the frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, drag, state.composing, state.selectedID, blocked]);
  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  if (!mounted || !held) return null;
  const shownDrag = visible ? drag : held!.drag;
  const shownCopy = visible ? copy : held!.copy;
  const listIsSide =
    listRect !== null &&
    listRect.width < listRect.viewportWidth * 0.65 &&
    listRect.height > listRect.viewportHeight * 0.65;
  return (
    <div
      className={[
        "os-file-drag-overlay",
        shownCopy.blocked ? "is-blocked" : "",
        shownDrag.overRow && !shownCopy.blocked ? "is-row" : "",
        shownDrag.overList && listIsSide && !shownCopy.blocked ? "is-list" : "",
        leaving ? "is-leaving" : "",
        !visible && !leaving ? "is-idle" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-hidden
    >
      <div
        className="os-file-drag-scrim"
        style={
          listRect && !shownCopy.blocked
            ? {
                clipPath: scrimClipPath(
                  listRect,
                  shownDrag.overList || shownDrag.overSidebar || shownDrag.overRow,
                ),
              }
            : undefined
        }
      />
      {listRect && !shownCopy.blocked ? (
        <div
          className="os-file-drag-list-tint"
          style={{
            left: listRect.left,
            top: listRect.top,
            width: listRect.width,
            height: listRect.height,
            borderRadius: `${listRect.radii.tl}px ${listRect.radii.tr}px ${listRect.radii.br}px ${listRect.radii.bl}px`,
          }}
        />
      ) : null}
      <div className="os-file-drag-stage">
        <DropArtwork badge={shownCopy.blocked ? "no" : "ok"} />
        <DropCopy copy={shownCopy} />
        <DropFilePill preview={shownDrag.preview} />
      </div>
    </div>
  );
}
