import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  capturePlacement,
  filledWorkArea,
  launchFrame,
  parseWindowPlacement,
  readWindowPlacement,
  writeWindowPlacement,
  type DisplayBox,
  type SavedWindow,
} from "./windowPlacement.js";

const laptop: DisplayBox = {
  id: 1,
  primary: true,
  bounds: { x: 0, y: 0, width: 1512, height: 982 },
  workArea: { x: 0, y: 25, width: 1512, height: 882 },
};

const external: DisplayBox = {
  id: 2,
  primary: false,
  bounds: { x: 1512, y: -200, width: 2560, height: 1440 },
  workArea: { x: 1512, y: -200, width: 2560, height: 1360 },
};

function saved(patch: Partial<SavedWindow> = {}): SavedWindow {
  return {
    x: 1700,
    y: -80,
    width: 1400,
    height: 900,
    maximized: false,
    fullscreen: false,
    displayId: external.id,
    displayX: external.bounds.x,
    displayY: external.bounds.y,
    displayWidth: external.bounds.width,
    displayHeight: external.bounds.height,
    ...patch,
  };
}

test("a first launch uses the default size and lets the OS pick the screen", () => {
  const frame = launchFrame(null, [laptop, external]);
  assert.equal(frame.width, DEFAULT_WINDOW_WIDTH);
  assert.equal(frame.height, DEFAULT_WINDOW_HEIGHT);
  assert.equal(frame.x, undefined);
  assert.equal(frame.y, undefined);
  assert.equal(frame.maximized, false);
});

test("the same layout comes back on the same monitor", () => {
  const frame = launchFrame(saved(), [laptop, external]);
  assert.deepEqual(
    { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
    { x: 1700, y: -80, width: 1400, height: 900 },
  );
});

test("a monitor that moved keeps the window on that monitor", () => {
  const moved: DisplayBox = {
    ...external,
    bounds: { x: -2560, y: 0, width: 2560, height: 1440 },
    workArea: { x: -2560, y: 0, width: 2560, height: 1360 },
  };
  const frame = launchFrame(saved(), [laptop, moved]);
  assert.equal(frame.x, -2560 + (1700 - 1512));
  assert.equal(frame.y, 0 + (-80 - -200));
  assert.equal(frame.width, 1400);
});

test("a missing monitor keeps the size on a visible screen", () => {
  const frame = launchFrame(saved(), [laptop]);
  assert.ok(frame.x != null && frame.y != null);
  assert.ok(frame.x >= laptop.workArea.x);
  assert.ok(frame.y >= laptop.workArea.y);
  assert.ok(frame.x + frame.width <= laptop.workArea.x + laptop.workArea.width);
  assert.ok(frame.y + frame.height <= laptop.workArea.y + laptop.workArea.height);
});

test("zoom and full screen come back with the frame", () => {
  const frame = launchFrame(saved({ maximized: true, fullscreen: true }), [laptop, external]);
  assert.equal(frame.maximized, true);
  assert.equal(frame.fullscreen, true);
  assert.equal(frame.x, 1700);
});

test("a broken record is ignored", () => {
  assert.equal(parseWindowPlacement(null), null);
  assert.equal(parseWindowPlacement({ x: 1, y: 2 }), null);
  assert.equal(parseWindowPlacement({ ...saved(), width: "wide" }), null);
});

test("a zoomed window dragged to another monitor is saved on that monitor", () => {
  const placement = capturePlacement({
    normal: { x: 40, y: 80, width: 1100, height: 700 },
    maximized: true,
    fullscreen: false,
    display: external,
  });
  assert.equal(placement.displayId, external.id);
  assert.equal(placement.x, external.workArea.x);
  assert.equal(placement.y, external.workArea.y);
  assert.equal(placement.width, 1100);
  assert.equal(placement.maximized, true);
  const frame = launchFrame(placement, [laptop, external]);
  assert.equal(frame.x, external.workArea.x);
  assert.equal(frame.maximized, true);
});

test("filling the screen uses the work area, not the full display", () => {
  assert.deepEqual(filledWorkArea(laptop.workArea), laptop.workArea);
  assert.notEqual(filledWorkArea(laptop.workArea).height, laptop.bounds.height);
});

test("prefs.json keeps the window and the other keys", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-window-"));
  const file = path.join(dir, "prefs.json");
  fs.writeFileSync(file, JSON.stringify({ appIcon: "dark", shortcuts: { version: 1 } }));
  writeWindowPlacement(file, saved());
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as { appIcon: string; shortcuts: { version: number } };
  assert.equal(raw.appIcon, "dark");
  assert.equal(raw.shortcuts.version, 1);
  assert.deepEqual(readWindowPlacement(file), saved());
});
