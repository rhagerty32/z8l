/** Horizontal split, vertical split, or single pane (list or thread, full width). */
export type LayoutMode = "horizontal" | "vertical" | "single";

export const LAYOUT_MODES: readonly LayoutMode[] = ["horizontal", "vertical", "single"];

/** How vertical layout turns on. `manual` stays where the shortcut left it. */
export type LayoutTrigger = "display" | "width" | "manual";

export const LAYOUT_TRIGGERS: readonly LayoutTrigger[] = ["display", "width", "manual"];

export function readLayoutMode(value: unknown): LayoutMode {
  return value === "vertical" || value === "single" ? value : "horizontal";
}

/** Split layouts only: automatic vertical follows display, width, or the shortcut. */
export function splitLayoutVertical(mode: LayoutMode, autoVertical: boolean): boolean {
  if (mode === "vertical") return true;
  if (mode === "single") return false;
  return autoVertical;
}

export function isSinglePaneMode(mode: LayoutMode): boolean {
  return mode === "single";
}

export function autoSwitchPaused(mode: LayoutMode): boolean {
  return mode === "single";
}

export const VERTICAL_LAYOUT = {
  /** Top band's share of the space above the thread, divider excluded. */
  defaultRatio: 0.4,
  topMin: 220,
  threadMin: 360,
  divider: 8,
  /** List pane at least this wide uses the one-line row. */
  wideListMin: 720,
  /** Tall enough for the two stacked hover buttons without clipping them. */
  wideRowHeight: 48,
  breakpointDefault: 1200,
  breakpointMin: 800,
  breakpointMax: 2000,
  /** Sidebar band shorter than this gets a fade above the pinned account. */
  sidebarFadeBelow: 716,
  threadColumn: 720,
  threadColumnMin: 480,
  nudge: 16,
  nudgeFast: 64,
  crossfadeMs: 160,
} as const;

export function readLayoutTrigger(value: unknown): LayoutTrigger {
  return value === "width" || value === "manual" || value === "display" ? value : "display";
}

/** A panel is portrait when its current bounds are taller than they are wide. */
export function displayIsPortrait(size: { width: number; height: number }): boolean {
  return size.height > size.width;
}

export function clampLayoutBreakpoint(value: number): number {
  if (!Number.isFinite(value)) return VERTICAL_LAYOUT.breakpointDefault;
  return Math.round(
    Math.min(VERTICAL_LAYOUT.breakpointMax, Math.max(VERTICAL_LAYOUT.breakpointMin, value)),
  );
}

/** Stored ratio, before the live window clamps it to the pixel minimums. */
export function sanitizeVerticalRatio(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return VERTICAL_LAYOUT.defaultRatio;
  return Math.min(0.95, Math.max(0.05, number));
}

export function verticalLayoutOn(input: {
  trigger: LayoutTrigger;
  manual: boolean;
  windowWidth: number;
  breakpoint: number;
  portrait: boolean;
}): boolean {
  if (input.trigger === "manual") return input.manual;
  if (input.trigger === "width") return input.windowWidth <= clampLayoutBreakpoint(input.breakpoint);
  return input.portrait;
}

/**
 * Keep a stored ratio, but never let the top band drop under 220 px or the
 * thread under 360 px. A window too short for both keeps the top at its minimum.
 */
export function clampVerticalRatio(ratio: number, bandHeight: number): number {
  const usable = bandHeight - VERTICAL_LAYOUT.divider;
  if (!(usable > 0)) return sanitizeVerticalRatio(ratio);
  const fallback = sanitizeVerticalRatio(ratio);
  if (usable <= VERTICAL_LAYOUT.topMin + VERTICAL_LAYOUT.threadMin) {
    return VERTICAL_LAYOUT.topMin / usable;
  }
  const minRatio = VERTICAL_LAYOUT.topMin / usable;
  const maxRatio = (usable - VERTICAL_LAYOUT.threadMin) / usable;
  return Math.min(maxRatio, Math.max(minRatio, fallback));
}

export function topPxFromRatio(ratio: number, bandHeight: number): number {
  const usable = Math.max(0, bandHeight - VERTICAL_LAYOUT.divider);
  return Math.round(clampVerticalRatio(ratio, bandHeight) * usable);
}

export function ratioFromTopPx(topPx: number, bandHeight: number): number {
  const usable = Math.max(1, bandHeight - VERTICAL_LAYOUT.divider);
  return clampVerticalRatio(topPx / usable, bandHeight);
}
