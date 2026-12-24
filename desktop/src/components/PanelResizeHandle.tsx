import { useCallback, useEffect, useRef, useState } from "react";
import { getAppPrefs, patchAppPrefs, setSidebarOpen, useAppPrefs } from "../appPrefs";
import {
  applyPanelWidthVar,
  dragPanelWidth,
  PANEL_LAYOUT,
  resolveSidebarDragEnd,
  type ResizablePanel,
} from "../panelLayout";
import { getState } from "../store";

const PREF_KEY: Record<ResizablePanel, "sidebarWidth" | "conversationListWidth" | "inspectorWidth"> = {
  sidebar: "sidebarWidth",
  conversationList: "conversationListWidth",
  inspector: "inspectorWidth",
};

const LABEL: Record<ResizablePanel, string> = {
  sidebar: "Resize sidebar",
  conversationList: "Resize conversation list",
  inspector: "Resize inspector",
};

type Props = {
  panel: ResizablePanel;
  /** `end` = right edge (drag right grows). `start` = left edge (drag left grows). */
  edge: "start" | "end";
};

export function PanelResizeHandle({ panel, edge }: Props) {
  const prefs = useAppPrefs();
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ startX: number; startWidth: number; lastWidth: number; requestedWidth: number } | null>(null);

  const currentWidth = prefs[PREF_KEY[panel]];
  const spec = PANEL_LAYOUT[panel];

  const measure = useCallback(
    (next: number, startWidth: number = next) => {
      const live = getAppPrefs();
      return dragPanelWidth(panel, next, startWidth, {
        windowWidth: window.innerWidth,
        sidebarWidth: live.sidebarWidth,
        sidebarOpen: live.sidebarOpen,
        listWidth: live.conversationListWidth,
        listOpen: live.conversationListOpen,
        inspectorWidth: live.inspectorWidth,
        inspectorOpen: live.inspectorOpen,
        paneCount: getState().threadLayout?.ids.length ?? 1,
      });
    },
    [panel],
  );

  const commit = useCallback(
    (width: number, startWidth: number = currentWidth) => {
      const clamped = measure(width, startWidth);
      const draggingNow = drag.current != null;
      if (!draggingNow) document.documentElement.classList.add("is-panel-resizing");
      applyPanelWidthVar(panel, clamped);
      patchAppPrefs({ [PREF_KEY[panel]]: clamped });
      if (!draggingNow) {
        requestAnimationFrame(() => {
          if (drag.current == null) document.documentElement.classList.remove("is-panel-resizing");
        });
      }
    },
    [measure, panel, currentWidth],
  );

  const endDrag = useCallback(
    (width: number | null, startWidth?: number) => {
      drag.current = null;
      setDragging(false);
      document.documentElement.classList.remove("is-panel-resizing");
      if (width != null) commit(width, startWidth ?? width);
    },
    [commit],
  );

  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: KeyboardEvent) => {
      const session = drag.current;
      if (event.key !== "Escape" || !session) return;
      event.preventDefault();
      applyPanelWidthVar(panel, session.startWidth);
      endDrag(session.startWidth);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dragging, endDrag, panel]);

  return (
    <div
      className={[
        "panel-resize-handle",
        edge === "start" ? "is-start" : "is-end",
        dragging ? "is-dragging" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      role="separator"
      aria-orientation="vertical"
      aria-label={LABEL[panel]}
      aria-valuemin={spec.min}
      aria-valuemax={spec.max}
      aria-valuenow={currentWidth}
      title="Drag to resize. Double-click to reset."
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if (document.querySelector("[data-z8l-menu]")) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        // Start from the width on screen, not the stored pref: if the two
        // have diverged, delta math from the pref crosses the hide
        // threshold early and the panel closes while still wide.
        const rendered = event.currentTarget.parentElement?.getBoundingClientRect().width ?? 0;
        const startWidth =
          panel === "sidebar" && rendered >= spec.min - 16 && rendered <= spec.max + 64
            ? Math.round(rendered)
            : currentWidth;
        drag.current = {
          startX: event.clientX,
          startWidth,
          lastWidth: startWidth,
          requestedWidth: startWidth,
        };
        setDragging(true);
        document.documentElement.classList.add("is-panel-resizing");
      }}
      onPointerMove={(event) => {
        const session = drag.current;
        if (!session || event.buttons === 0) return;
        const delta = event.clientX - session.startX;
        const requested = session.startWidth + (edge === "end" ? delta : -delta);
        session.requestedWidth = requested;
        // Below the sidebar minimum the panel holds at its minimum as a
        // preview; it only closes if released down there (see onPointerUp),
        // and dragging back out resumes the resize. No instant close.
        const next = measure(requested, session.startWidth);
        session.lastWidth = next;
        applyPanelWidthVar(panel, next);
      }}
      onPointerUp={() => {
        const session = drag.current;
        if (!session) return;
        if (panel === "sidebar") {
          const outcome = resolveSidebarDragEnd(session.requestedWidth);
          if (outcome.action === "hide") {
            // Restore the pre-drag width var so reopening comes back at the
            // width it had; the stored pref was never touched.
            applyPanelWidthVar(panel, session.startWidth);
            endDrag(null);
            setSidebarOpen(false);
            return;
          }
          endDrag(outcome.width, session.startWidth);
          return;
        }
        endDrag(session.lastWidth, session.startWidth);
      }}
      onPointerCancel={() => {
        const session = drag.current;
        if (!session) return;
        applyPanelWidthVar(panel, session.startWidth);
        endDrag(session.startWidth);
      }}
      onLostPointerCapture={() => {
        const session = drag.current;
        if (!session) return;
        endDrag(session.lastWidth, session.startWidth);
      }}
      onDoubleClick={() => {
        if (document.querySelector("[data-z8l-menu]")) return;
        commit(spec.default);
      }}
      onKeyDown={(event) => {
        if (document.querySelector("[data-z8l-menu]")) return;
        const step = event.shiftKey ? 32 : 8;
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          commit(currentWidth + (edge === "end" ? -step : step));
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          commit(currentWidth + (edge === "end" ? step : -step));
        } else if (event.key === "Home") {
          event.preventDefault();
          commit(spec.default);
        } else if (event.key === "Escape" && drag.current) {
          event.preventDefault();
          applyPanelWidthVar(panel, drag.current.startWidth);
          endDrag(drag.current.startWidth);
        }
      }}
    />
  );
}
