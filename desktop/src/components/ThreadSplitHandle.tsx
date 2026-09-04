import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { applyLayoutVars, DEFAULT_RATIOS } from "../threadLayout";
import { getState } from "../store";

type Props = {
  workspaceRef: RefObject<HTMLElement | null>;
  axis: "col" | "row";
  index: number;
  area?: string;
};

export function ThreadSplitHandle({ workspaceRef, axis, index, area }: Props) {
  const prefs = useAppPrefs();
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ start: number; startRatio: number; lastRatio: number } | null>(null);
  const kind = getState().threadLayout?.kind ?? "row";

  const commit = useCallback(
    (ratio: number) => {
      const el = workspaceRef.current;
      const next = {
        col0: axis === "col" && index === 0 ? ratio : prefs.threadSplitRatio,
        col1: axis === "col" && index === 1 ? ratio : prefs.threadSplitCol1,
        row: axis === "row" ? ratio : prefs.threadSplitRow,
      };
      applyLayoutVars(kind, next, el?.clientWidth ?? window.innerWidth, el?.clientHeight ?? window.innerHeight);
      patchAppPrefs({
        threadSplitRatio: next.col0,
        threadSplitCol1: next.col1,
        threadSplitRow: next.row,
      });
    },
    [axis, index, kind, prefs.threadSplitCol1, prefs.threadSplitRatio, prefs.threadSplitRow, workspaceRef],
  );

  const currentRatio =
    axis === "row" ? prefs.threadSplitRow : index === 1 ? prefs.threadSplitCol1 : prefs.threadSplitRatio;

  const endDrag = useCallback(
    (ratio: number | null) => {
      drag.current = null;
      setDragging(false);
      document.documentElement.classList.remove("is-panel-resizing");
      if (ratio != null) commit(ratio);
    },
    [commit],
  );

  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: KeyboardEvent) => {
      const current = drag.current;
      if (event.key !== "Escape" || !current) return;
      event.preventDefault();
      commit(current.startRatio);
      endDrag(current.startRatio);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commit, dragging, endDrag]);

  return (
    <div
      className={["panel-resize-handle", "thread-split-handle", dragging ? "is-dragging" : ""]
        .filter(Boolean)
        .join(" ")}
      data-axis={axis}
      data-index={String(index)}
      style={area ? { gridArea: area } : undefined}
      role="separator"
      aria-orientation={axis === "row" ? "horizontal" : "vertical"}
      aria-label={axis === "row" ? "Resize rows" : "Resize columns"}
      aria-valuemin={20}
      aria-valuemax={80}
      aria-valuenow={Math.round(currentRatio * 100)}
      title="Drag to resize. Double-click to reset."
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          start: axis === "row" ? event.clientY : event.clientX,
          startRatio: currentRatio,
          lastRatio: currentRatio,
        };
        setDragging(true);
        document.documentElement.classList.add("is-panel-resizing");
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current) return;
        const el = workspaceRef.current;
        const size = axis === "row" ? (el?.clientHeight ?? 1) : (el?.clientWidth ?? 1);
        const delta = (axis === "row" ? event.clientY : event.clientX) - current.start;
        const next = clampHandle(current.startRatio + delta / size);
        current.lastRatio = next;
        applyLayoutVars(
          kind,
          {
            col0: axis === "col" && index === 0 ? next : prefs.threadSplitRatio,
            col1: axis === "col" && index === 1 ? next : prefs.threadSplitCol1,
            row: axis === "row" ? next : prefs.threadSplitRow,
          },
          el?.clientWidth ?? window.innerWidth,
          el?.clientHeight ?? window.innerHeight,
        );
      }}
      onPointerUp={() => {
        const current = drag.current;
        if (!current) return;
        endDrag(current.lastRatio);
      }}
      onPointerCancel={() => {
        const current = drag.current;
        if (!current) return;
        applyLayoutVars(
          kind,
          {
            col0: prefs.threadSplitRatio,
            col1: prefs.threadSplitCol1,
            row: prefs.threadSplitRow,
          },
          workspaceRef.current?.clientWidth ?? window.innerWidth,
          workspaceRef.current?.clientHeight ?? window.innerHeight,
        );
        endDrag(current.startRatio);
      }}
      onLostPointerCapture={() => {
        const current = drag.current;
        if (!current) return;
        endDrag(current.lastRatio);
      }}
      onDoubleClick={() => commit(axis === "col" && index === 1 ? DEFAULT_RATIOS.col1 : 0.5)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 0.08 : 0.02;
        const backward = axis === "row" ? "ArrowUp" : "ArrowLeft";
        const forward = axis === "row" ? "ArrowDown" : "ArrowRight";
        if (event.key === backward) {
          event.preventDefault();
          commit(currentRatio - step);
        } else if (event.key === forward) {
          event.preventDefault();
          commit(currentRatio + step);
        } else if (event.key === "Home") {
          event.preventDefault();
          commit(0.5);
        }
      }}
    />
  );
}

function clampHandle(value: number) {
  return Math.min(0.7, Math.max(0.2, value));
}
