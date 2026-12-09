import { useCallback, useEffect, useRef, useState } from "react";
import { getAppPrefs, patchAppPrefs, useAppPrefs } from "../appPrefs";
import { ratioFromTopPx, topPxFromRatio, VERTICAL_LAYOUT } from "../verticalLayout";

function bandBox(): { height: number; top: number } | null {
  const wrapper = document.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]');
  if (!wrapper) return null;
  const style = getComputedStyle(wrapper);
  const pad = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
  const height = Math.max(0, wrapper.clientHeight - pad);
  return { height, top: topPxFromRatio(getAppPrefs().verticalSplitRatio, height) };
}

function paintTop(top: number) {
  document.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')?.style.setProperty("--vertical-top", `${top}px`);
}

/** The gutter between the list band and the thread. Drag, keys, and double-click all write a ratio. */
export function VerticalSplit() {
  const prefs = useAppPrefs();
  const [dragging, setDragging] = useState(false);
  const [readout, setReadout] = useState<{ top: number; thread: number } | null>(null);
  const drag = useRef<{ startY: number; startTop: number; lastTop: number; band: number } | null>(null);

  const apply = useCallback((top: number, band: number, save: boolean) => {
    const ratio = ratioFromTopPx(top, band);
    const next = topPxFromRatio(ratio, band);
    paintTop(next);
    const thread = Math.max(0, band - VERTICAL_LAYOUT.divider - next);
    setReadout({ top: next, thread });
    if (save) patchAppPrefs({ verticalSplitRatio: ratio });
    return next;
  }, []);

  useEffect(() => {
    if (drag.current) return;
    const box = bandBox();
    if (!box) return;
    paintTop(box.top);
    setReadout(null);
  }, [prefs.verticalSplitRatio]);

  useEffect(() => {
    const wrapper = document.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]');
    if (!wrapper) return;
    const measure = () => {
      if (drag.current) return;
      const box = bandBox();
      if (box) paintTop(box.top);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, []);

  const endDrag = useCallback(
    (save: boolean) => {
      const session = drag.current;
      drag.current = null;
      setDragging(false);
      document.documentElement.classList.remove("is-panel-resizing");
      if (!session) return;
      if (save) apply(session.lastTop, session.band, true);
      else apply(session.startTop, session.band, false);
      setReadout(null);
    },
    [apply],
  );

  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !drag.current) return;
      event.preventDefault();
      endDrag(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dragging, endDrag]);

  return (
    <div
      className={dragging ? "vertical-split is-dragging" : "vertical-split"}
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize list and thread"
      aria-valuemin={VERTICAL_LAYOUT.topMin}
      aria-valuenow={readout?.top}
      title="Drag to resize. Double-click to reset."
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const box = bandBox();
        if (!box) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { startY: event.clientY, startTop: box.top, lastTop: box.top, band: box.height };
        setDragging(true);
        setReadout({ top: box.top, thread: Math.max(0, box.height - VERTICAL_LAYOUT.divider - box.top) });
        document.documentElement.classList.add("is-panel-resizing");
      }}
      onPointerMove={(event) => {
        const session = drag.current;
        if (!session) return;
        const next = apply(session.startTop + (event.clientY - session.startY), session.band, false);
        session.lastTop = next;
      }}
      onPointerUp={() => endDrag(true)}
      onPointerCancel={() => endDrag(false)}
      onLostPointerCapture={() => {
        if (drag.current) endDrag(true);
      }}
      onDoubleClick={() => {
        const box = bandBox();
        if (!box) return;
        apply(topPxFromRatio(VERTICAL_LAYOUT.defaultRatio, box.height), box.height, true);
        patchAppPrefs({ verticalSplitRatio: VERTICAL_LAYOUT.defaultRatio });
      }}
      onKeyDown={(event) => {
        const box = bandBox();
        if (!box) return;
        const step = event.shiftKey ? VERTICAL_LAYOUT.nudgeFast : VERTICAL_LAYOUT.nudge;
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          event.stopPropagation();
          const delta = event.key === "ArrowDown" ? step : -step;
          apply(box.top + delta, box.height, true);
        } else if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          apply(topPxFromRatio(VERTICAL_LAYOUT.defaultRatio, box.height), box.height, true);
          patchAppPrefs({ verticalSplitRatio: VERTICAL_LAYOUT.defaultRatio });
        }
      }}
    >
      <span className="vertical-split-grab" />
      {dragging && readout ? (
        <span className="vertical-split-readout">
          {readout.top} / {readout.thread}
        </span>
      ) : null}
    </div>
  );
}
