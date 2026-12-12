import { useSyncExternalStore } from "react";
import { getAppPrefs, patchAppPrefs, useAppPrefs } from "./appPrefs";
import { desktopAPI } from "./desktopApi";
import { readLayoutMode, splitLayoutVertical, verticalLayoutOn } from "./verticalLayout";

let portrait = false;
let windowWidth = typeof window === "undefined" ? 1200 : window.innerWidth;
const portraitListeners = new Set<() => void>();
const widthListeners = new Set<() => void>();

function emitPortrait() {
  for (const listener of portraitListeners) listener();
}

function emitWidth() {
  for (const listener of widthListeners) listener();
}

export function getDisplayPortrait() {
  return portrait;
}

export function subscribeDisplayPortrait(listener: () => void) {
  portraitListeners.add(listener);
  return () => portraitListeners.delete(listener);
}

export function setDisplayPortrait(next: boolean) {
  if (next === portrait) return;
  portrait = next;
  emitPortrait();
}

export function getWindowWidth() {
  return windowWidth;
}

export function subscribeWindowWidth(listener: () => void) {
  widthListeners.add(listener);
  return () => widthListeners.delete(listener);
}

export function noteWindowWidth(next: number) {
  if (!Number.isFinite(next) || next === windowWidth) return;
  windowWidth = next;
  emitWidth();
}

if (typeof window !== "undefined") {
  window.addEventListener("resize", () => noteWindowWidth(window.innerWidth));
}

function autoVerticalOn(): boolean {
  const prefs = getAppPrefs();
  return verticalLayoutOn({
    trigger: prefs.layoutTrigger,
    manual: prefs.layoutManualVertical,
    windowWidth,
    breakpoint: prefs.layoutWidthBreakpoint,
    portrait,
  });
}

export function currentVerticalOn(): boolean {
  return splitLayoutVertical(readLayoutMode(getAppPrefs().layoutMode), autoVerticalOn());
}

export function currentLayoutMode() {
  return readLayoutMode(getAppPrefs().layoutMode);
}

/** Shortcut and View menu: keep the opposite of what's showing, and stop following auto or width. */
export function toggleVerticalFromShortcut() {
  const prefs = getAppPrefs();
  if (readLayoutMode(prefs.layoutMode) === "single") return;
  patchAppPrefs({
    layoutTrigger: "manual",
    layoutManualVertical: !splitLayoutVertical(readLayoutMode(prefs.layoutMode), autoVerticalOn()),
  });
}

export function useDisplayPortrait() {
  return useSyncExternalStore(subscribeDisplayPortrait, getDisplayPortrait, () => false);
}

export function useWindowWidth() {
  return useSyncExternalStore(subscribeWindowWidth, getWindowWidth, () => 1200);
}

export function useVerticalLayout(): boolean {
  const prefs = useAppPrefs();
  const portraitNow = useDisplayPortrait();
  const width = useWindowWidth();
  const auto = verticalLayoutOn({
    trigger: prefs.layoutTrigger,
    manual: prefs.layoutManualVertical,
    windowWidth: width,
    breakpoint: prefs.layoutWidthBreakpoint,
    portrait: portraitNow,
  });
  return splitLayoutVertical(prefs.layoutMode, auto);
}

export function useLayoutMode() {
  return useAppPrefs().layoutMode;
}

/** Ask the main process which way the window's display is turned, and keep listening. */
export function startDisplayPortrait() {
  const api = desktopAPI();
  if (!api?.displayPortrait && !api?.onDisplayPortrait) return;
  api.onDisplayPortrait?.(setDisplayPortrait);
  let tries = 0;
  const pull = () => {
    void api.displayPortrait?.()
      .then((value) => {
        if (typeof value === "boolean") setDisplayPortrait(value);
      })
      .catch(() => {
        if (tries++ < 8) window.setTimeout(pull, 300);
      });
  };
  pull();
}
