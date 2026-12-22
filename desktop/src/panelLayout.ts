export type ResizablePanel = "sidebar" | "conversationList" | "inspector";

export const PANEL_LAYOUT = {
  sidebar: { default: 216, min: 168, max: 360 },
  conversationList: { default: 360, min: 200, max: 520 },
  inspector: { default: 220, min: 176, max: 400 },
  threadMin: 280,
  sidebarIconWidth: 56,
} as const;

export const PANEL_CSS_VARS: Record<ResizablePanel, string> = {
  sidebar: "--sidebar-width",
  conversationList: "--list-width",
  inspector: "--inspector-width",
};

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function readPanelWidth(raw: unknown, panel: ResizablePanel): number {
  const spec = PANEL_LAYOUT[panel];
  // Unset storage is null. Number(null) is 0, which would clamp to the minimum.
  if (raw == null || raw === "") return spec.default;
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) return spec.default;
  return Math.round(clamp(value, spec.min, spec.max));
}

export function clampPanelWidth(
  panel: ResizablePanel,
  next: number,
  ctx: {
    windowWidth: number;
    sidebarWidth: number;
    sidebarOpen: boolean;
    listWidth: number;
    listOpen: boolean;
    inspectorWidth: number;
    inspectorOpen: boolean;
    paneCount?: number;
  },
) {
  const spec = PANEL_LAYOUT[panel];
  const sidebarTaken = ctx.sidebarOpen ? ctx.sidebarWidth : 0;
  const listTaken = ctx.listOpen ? ctx.listWidth : 0;
  const inspectorTaken = ctx.inspectorOpen ? ctx.inspectorWidth : 0;
  const others =
    (panel === "sidebar" ? 0 : sidebarTaken) +
    (panel === "conversationList" ? 0 : listTaken) +
    (panel === "inspector" ? 0 : inspectorTaken);
  const panes = Math.max(1, Math.min(4, ctx.paneCount ?? 1));
  const cols = panes >= 3 ? (panes === 3 ? 3 : 2) : panes === 2 ? 2 : 1;
  const threadReserve = PANEL_LAYOUT.threadMin * cols + 8 * Math.max(0, cols - 1);
  const maxByWindow = ctx.windowWidth - others - threadReserve;
  return Math.round(clamp(next, spec.min, Math.max(spec.min, Math.min(spec.max, maxByWindow))));
}

/** Dragging the sidebar narrower than its minimum hides it. */
export function sidebarDragHides(requestedWidth: number): boolean {
  return requestedWidth < PANEL_LAYOUT.sidebar.min;
}

export function applyPanelWidthVar(panel: ResizablePanel, width: number) {
  const px = `${Math.round(width)}px`;
  document.documentElement.style.setProperty(PANEL_CSS_VARS[panel], px);
  if (panel === "sidebar") {
    document
      .querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')
      ?.style.setProperty(PANEL_CSS_VARS.sidebar, px);
  }
}
