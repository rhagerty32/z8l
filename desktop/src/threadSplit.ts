import { applyLayoutVars, DEFAULT_RATIOS, THREAD_LAYOUT, type LayoutRatios } from "./threadLayout.ts";
import { clamp } from "./panelLayout.ts";

export type SplitSide = "left" | "right";
export type SplitZone = SplitSide | null;

export const THREAD_SPLIT = {
  minPane: THREAD_LAYOUT.minPane,
  gutter: THREAD_LAYOUT.gutter,
  hysteresis: THREAD_LAYOUT.hysteresis,
  defaultRatio: 0.5,
  dragThreshold: THREAD_LAYOUT.dragThreshold,
} as const;

export function clampSplitRatio(ratio: number, workspaceWidth: number): number {
  const min = THREAD_SPLIT.minPane;
  const usable = workspaceWidth - THREAD_SPLIT.gutter;
  if (!Number.isFinite(ratio)) return THREAD_SPLIT.defaultRatio;
  if (usable < min * 2) return THREAD_SPLIT.defaultRatio;
  const minRatio = min / usable;
  return clamp(ratio, minRatio, 1 - minRatio);
}

export function readSplitRatio(raw: unknown): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) return THREAD_SPLIT.defaultRatio;
  return clamp(value, 0.2, 0.8);
}

export function applySplitVars(ratio: number) {
  const width = typeof window === "undefined" ? 1200 : window.innerWidth;
  const height = typeof window === "undefined" ? 800 : window.innerHeight;
  applyLayoutVars("row", { ...DEFAULT_RATIOS, col0: ratio }, width, height);
}

export function applyStoredLayoutVars(ratios: LayoutRatios, kind: "row" | "row3" | "stack" | "grid" | "single" = "row") {
  const width = typeof window === "undefined" ? 1200 : window.innerWidth;
  const height = typeof window === "undefined" ? 800 : window.innerHeight;
  applyLayoutVars(kind, ratios, width, height);
}
