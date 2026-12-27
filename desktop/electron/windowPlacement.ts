import fs from "node:fs";
import { writeFileAtomic } from "./atomicFile.js";

/** Default mailbox frame. The first launch has no saved place, so the OS picks the screen. */
export const DEFAULT_WINDOW_WIDTH = 1280;
export const DEFAULT_WINDOW_HEIGHT = 840;

/** The usable screen, without the menu bar or Dock. A normal window, not fullscreen. */
export function filledWorkArea(workArea: Rect): Rect {
  return { x: workArea.x, y: workArea.y, width: workArea.width, height: workArea.height };
}
const MIN_WIDTH = 880;
const MIN_HEIGHT = 560;
const MAX_EDGE = 16_000;
const MAX_COORD = 100_000;

export type Rect = { x: number; y: number; width: number; height: number };

/** One screen, in the same coordinates Electron uses for window bounds. */
export type DisplayBox = {
  id: number;
  primary: boolean;
  bounds: Rect;
  workArea: Rect;
};

/**
 * Last mailbox window. `x` and `y` are the normal (not zoomed) frame.
 * The display fields name the monitor the window was actually on.
 */
export type SavedWindow = {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
  fullscreen: boolean;
  displayId: number;
  displayX: number;
  displayY: number;
  displayWidth: number;
  displayHeight: number;
};

/** What `BrowserWindow` should open with. Omit `x` and `y` to let the OS place the window. */
export type LaunchFrame = {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
  fullscreen: boolean;
};

function finiteInt(value: unknown, limit: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (Math.abs(rounded) > limit) return null;
  return rounded;
}

function clampSize(width: number, height: number): { width: number; height: number } {
  return {
    width: Math.min(MAX_EDGE, Math.max(MIN_WIDTH, width)),
    height: Math.min(MAX_EDGE, Math.max(MIN_HEIGHT, height)),
  };
}

/** Drop a broken record. A missing file is not an error. */
export function parseWindowPlacement(value: unknown): SavedWindow | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const x = finiteInt(raw.x, MAX_COORD);
  const y = finiteInt(raw.y, MAX_COORD);
  const width = finiteInt(raw.width, MAX_EDGE);
  const height = finiteInt(raw.height, MAX_EDGE);
  const displayId = finiteInt(raw.displayId, MAX_COORD);
  const displayX = finiteInt(raw.displayX, MAX_COORD);
  const displayY = finiteInt(raw.displayY, MAX_COORD);
  const displayWidth = finiteInt(raw.displayWidth, MAX_EDGE);
  const displayHeight = finiteInt(raw.displayHeight, MAX_EDGE);
  if (
    x == null ||
    y == null ||
    width == null ||
    height == null ||
    displayId == null ||
    displayX == null ||
    displayY == null ||
    displayWidth == null ||
    displayHeight == null ||
    displayWidth < 1 ||
    displayHeight < 1
  ) {
    return null;
  }
  const size = clampSize(width, height);
  return {
    x,
    y,
    width: size.width,
    height: size.height,
    maximized: raw.maximized === true,
    fullscreen: raw.fullscreen === true,
    displayId,
    displayX,
    displayY,
    displayWidth,
    displayHeight,
  };
}

function overlap(aStart: number, aSpan: number, bStart: number, bSpan: number): number {
  return Math.max(0, Math.min(aStart + aSpan, bStart + bSpan) - Math.max(aStart, bStart));
}

/** The top of the window can be grabbed on this work area. */
function topIsVisible(frame: Rect, work: Rect): boolean {
  const band = Math.min(48, frame.height);
  const across = overlap(frame.x, frame.width, work.x, work.width);
  const down = overlap(frame.y, band, work.y, work.height);
  return across >= Math.min(80, frame.width) && down >= Math.min(24, band);
}

function frameOnSomeDisplay(frame: Rect, displays: DisplayBox[]): boolean {
  return displays.some((display) => topIsVisible(frame, display.workArea));
}

/** Pull a window fully inside a work area. Keep the user's size when the area is large enough. */
function fitInside(frame: Rect, work: Rect): Rect {
  const width = Math.min(frame.width, work.width);
  const height = Math.min(frame.height, work.height);
  let x = frame.x;
  let y = frame.y;
  if (x < work.x) x = work.x;
  if (y < work.y) y = work.y;
  if (x + width > work.x + work.width) x = work.x + work.width - width;
  if (y + height > work.y + work.height) y = work.y + work.height - height;
  return { x, y, width, height };
}

function primaryDisplay(displays: DisplayBox[]): DisplayBox {
  return displays.find((display) => display.primary) ?? displays[0];
}

/**
 * Put the saved frame on the same monitor when that monitor is still connected.
 * A moved monitor keeps the same offset from its origin.
 * A missing monitor keeps the size and lands on a screen the user can see.
 */
export function launchFrame(saved: SavedWindow | null, displays: DisplayBox[]): LaunchFrame {
  const fallback: LaunchFrame = {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    maximized: false,
    fullscreen: false,
  };
  if (!saved || displays.length === 0) return fallback;

  const sameId = displays.find((display) => display.id === saved.displayId);
  const placed: Rect = {
    x: (sameId ? sameId.bounds.x : saved.displayX) + (saved.x - saved.displayX),
    y: (sameId ? sameId.bounds.y : saved.displayY) + (saved.y - saved.displayY),
    width: saved.width,
    height: saved.height,
  };

  let frame = placed;
  if (!frameOnSomeDisplay(placed, displays)) {
    const sameSize = displays.find(
      (display) => display.bounds.width === saved.displayWidth && display.bounds.height === saved.displayHeight,
    );
    const host = sameId ?? sameSize ?? primaryDisplay(displays);
    const onHost: Rect = {
      x: host.bounds.x + (saved.x - saved.displayX),
      y: host.bounds.y + (saved.y - saved.displayY),
      width: saved.width,
      height: saved.height,
    };
    frame = fitInside(onHost, host.workArea);
  }

  return {
    x: frame.x,
    y: frame.y,
    width: frame.width,
    height: frame.height,
    maximized: saved.maximized,
    fullscreen: saved.fullscreen,
  };
}

function intersects(frame: Rect, area: Rect): boolean {
  return overlap(frame.x, frame.width, area.x, area.width) > 0 && overlap(frame.y, frame.height, area.y, area.height) > 0;
}

/**
 * Remember the normal size, and the monitor the window is on right now.
 * A zoomed window that was dragged to another monitor keeps that monitor.
 */
export function capturePlacement(input: {
  normal: Rect;
  maximized: boolean;
  fullscreen: boolean;
  display: DisplayBox;
}): SavedWindow {
  const size = clampSize(Math.round(input.normal.width), Math.round(input.normal.height));
  let x = Math.round(input.normal.x);
  let y = Math.round(input.normal.y);
  if (!intersects({ x, y, width: size.width, height: size.height }, input.display.bounds)) {
    x = input.display.workArea.x;
    y = input.display.workArea.y;
  }
  return {
    x,
    y,
    width: size.width,
    height: size.height,
    maximized: input.maximized,
    fullscreen: input.fullscreen,
    displayId: input.display.id,
    displayX: input.display.bounds.x,
    displayY: input.display.bounds.y,
    displayWidth: input.display.bounds.width,
    displayHeight: input.display.bounds.height,
  };
}

function readRawPrefs(file: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function readWindowPlacement(file: string): SavedWindow | null {
  return parseWindowPlacement(readRawPrefs(file).window);
}

/** Write `window` into prefs.json and leave every other key alone. */
export function writeWindowPlacement(file: string, placement: SavedWindow): void {
  const clean = parseWindowPlacement(placement);
  if (!clean) return;
  const next = { ...readRawPrefs(file), window: clean };
  writeFileAtomic(file, JSON.stringify(next, null, 2));
}
