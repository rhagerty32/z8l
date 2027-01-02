import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  TOAST_ACCOUNT_SELECTOR,
  TOAST_GAP_PX,
  TOAST_HEADER_SELECTOR,
  TOAST_LEAVE_MS,
  TOAST_LIST_MAX_WIDTH_PX,
  TOAST_LIST_SELECTOR,
  TOAST_FLOATING_SEND_SELECTOR,
  TOAST_FOOTER_BAR_SELECTOR,
  TOAST_SIDEBAR_MAX_WIDTH_PX,
  TOAST_SIDEBAR_MIN_WIDTH_PX,
  TOAST_SIDEBAR_SELECTOR,
  TOAST_THREAD_MAX_WIDTH_PX,
  TOAST_THREAD_SELECTOR,
  lockedToastPlace,
  sidebarIsToastHost,
  toastDockFrame,
} from "./toastPlacement.ts";

const srcRoot = dirname(fileURLToPath(import.meta.url));
const viewport = { width: 1280, height: 800 };

const sidebar: { top: number; right: number; bottom: number; left: number } = {
  top: 44,
  right: 216,
  bottom: 800,
  left: 0,
};
const account = { top: 748, right: 204, bottom: 788, left: 12 };
const thread = { top: 44, right: 1048, bottom: 800, left: 224 };
const header = { top: 44, right: 1048, bottom: 92, left: 224 };
const list = { top: 44, right: 420, bottom: 800, left: 8 };

test("an expanded sidebar hosts the toast above the account chip", () => {
  const frame = toastDockFrame(sidebar, account, thread, header, viewport);
  assert.equal(frame.place, "sidebar");
  assert.equal(frame.left, sidebar.left + TOAST_GAP_PX);
  assert.equal(frame.bottom, viewport.height - account.top + TOAST_GAP_PX);
  assert.equal(frame.top, null);
  assert.equal(frame.right, null);
  assert.ok(frame.width <= TOAST_SIDEBAR_MAX_WIDTH_PX);
  assert.ok(frame.left + frame.width <= sidebar.right - TOAST_GAP_PX + 1);
});

test("a closed sidebar is not a toast host", () => {
  const off = { top: 44, right: -8, bottom: 800, left: -216 };
  assert.equal(sidebarIsToastHost(off, viewport), false);
  const frame = toastDockFrame(off, null, thread, header, viewport, list);
  assert.equal(frame.place, "list");
  assert.equal(frame.left, Math.round(list.left + (list.right - list.left - frame.width) / 2));
  assert.equal(frame.bottom, viewport.height - list.bottom + TOAST_GAP_PX);
  assert.equal(frame.top, null);
  assert.equal(frame.right, null);
  assert.ok(frame.width <= TOAST_LIST_MAX_WIDTH_PX);
  assert.ok(frame.left > list.left + TOAST_GAP_PX);
  assert.ok(frame.left + frame.width < list.right - TOAST_GAP_PX);
});

test("a hover peek is not an open sidebar", () => {
  const frame = toastDockFrame(sidebar, account, thread, header, viewport, list, { sidebarOpen: false });
  assert.equal(frame.place, "list");
  assert.equal(frame.left, Math.round(list.left + (list.right - list.left - frame.width) / 2));
});

test("a toast locked to the list stays on the list after the sidebar opens", () => {
  const frame = toastDockFrame(sidebar, account, thread, header, viewport, list, { sidebarOpen: true, lock: "list" });
  assert.equal(frame.place, "list");
  assert.equal(lockedToastPlace("list", "sidebar"), "list");
  assert.equal(lockedToastPlace(undefined, "sidebar"), "sidebar");
});

test("an icon-rail sidebar docks the toast on the thread list", () => {
  const rail = { top: 44, right: 56, bottom: 800, left: 0 };
  assert.ok(rail.right - rail.left < TOAST_SIDEBAR_MIN_WIDTH_PX);
  assert.equal(sidebarIsToastHost(rail, viewport), false);
  const frame = toastDockFrame(rail, account, thread, header, viewport, list);
  assert.equal(frame.place, "list");
  assert.equal(frame.left, Math.round(list.left + (list.right - list.left - frame.width) / 2));
  assert.equal(frame.bottom, viewport.height - list.bottom + TOAST_GAP_PX);
  assert.equal(frame.top, null);
});

test("with no sidebar and no thread list the toast uses the reading pane", () => {
  const off = { top: 44, right: -8, bottom: 800, left: -216 };
  const frame = toastDockFrame(off, null, thread, header, viewport, null);
  assert.equal(frame.place, "thread");
  assert.equal(frame.top, header.bottom + TOAST_GAP_PX);
  assert.equal(frame.right, viewport.width - thread.right + TOAST_GAP_PX);
  assert.equal(frame.bottom, null);
  assert.ok(frame.width <= TOAST_THREAD_MAX_WIDTH_PX);
});

test("with no sidebar and no thread the pile sits in the lower-left", () => {
  const frame = toastDockFrame(null, null, null, null, viewport);
  assert.equal(frame.place, "sidebar");
  assert.equal(frame.left, TOAST_GAP_PX);
  assert.equal(frame.bottom, TOAST_GAP_PX);
});

test("the toast stack CSS docks in the sidebar and leaves quickly", () => {
  const css = readFileSync(join(srcRoot, "index.css"), "utf8");
  assert.match(css, /\.action-toasts \{[\s\S]*?left:\s*var\(--toast-left/);
  assert.match(css, /\.action-toasts \{[\s\S]*?bottom:\s*var\(--toast-bottom/);
  assert.match(css, /transform-origin:\s*bottom left/);
  assert.match(css, /opacity 140ms/);
  assert.match(css, /transform 160ms/);
  assert.doesNotMatch(css, /toastopt|toastspot|is-spot-3|sidebar-toast-anchor/);
  assert.equal(TOAST_LEAVE_MS, 160);
});

test("ActionToasts measures the sidebar instead of the composer corner", () => {
  const source = readFileSync(join(srcRoot, "components/ActionToasts.tsx"), "utf8");
  const sidebarSource = readFileSync(join(srcRoot, "components/Sidebar.tsx"), "utf8");
  assert.match(source, /toastDockFrame/);
  assert.match(source, /lockedToastPlace/);
  assert.match(source, /sidebarOpen/);
  assert.match(source, /TOAST_SIDEBAR_SELECTOR/);
  assert.match(source, /TOAST_ACCOUNT_SELECTOR/);
  assert.match(source, /TOAST_LIST_SELECTOR/);
  assert.doesNotMatch(source, /toastCornerStyle|TOAST_OBSTACLE_SELECTOR|toastPrototype|toastopt|toastspot/);
  assert.doesNotMatch(sidebarSource, /sidebar-toast-anchor/);
  assert.match(TOAST_SIDEBAR_SELECTOR, /sidebar-inner/);
  assert.match(TOAST_ACCOUNT_SELECTOR, /sidebar-account/);
  assert.match(TOAST_LIST_SELECTOR, /list-pane/);
  assert.match(TOAST_THREAD_SELECTOR, /thread-pane/);
  assert.match(TOAST_HEADER_SELECTOR, /thread-header/);
});

test("status bars push the sidebar toast above the whole stack (#152)", () => {
  // Footer stack, top to bottom: indexing, syncing, sending, account chip.
  const indexing = { top: 640, right: 208, bottom: 676, left: 8 };
  const syncing = { top: 680, right: 208, bottom: 712, left: 8 };
  const sending = { top: 716, right: 208, bottom: 744, left: 8 };
  const dock = (obstacles: (typeof indexing | null)[]) =>
    toastDockFrame(sidebar, account, thread, header, viewport, list, { obstacles });

  // No bars: the normal spot above the account chip, unchanged.
  assert.equal(dock([]).bottom, viewport.height - account.top + TOAST_GAP_PX);
  assert.equal(dock([null, undefined as never]).bottom, viewport.height - account.top + TOAST_GAP_PX);
  // One bar: above it. Two bars: above both. Three: above the stack.
  assert.equal(dock([sending]).bottom, viewport.height - sending.top + TOAST_GAP_PX);
  assert.equal(dock([syncing, sending]).bottom, viewport.height - syncing.top + TOAST_GAP_PX);
  assert.equal(dock([indexing, syncing, sending]).bottom, viewport.height - indexing.top + TOAST_GAP_PX);
  // Order of measurement does not matter, and every step moves up.
  assert.equal(dock([sending, indexing, syncing]).bottom, dock([indexing, syncing, sending]).bottom);
  assert.ok(dock([sending]).bottom! < dock([syncing, sending]).bottom!);
  assert.ok(dock([syncing, sending]).bottom! < dock([indexing, syncing, sending]).bottom!);
  // A bar outside the sidebar horizontally is not an obstacle.
  const elsewhere = { top: 600, right: 900, bottom: 640, left: 700 };
  assert.equal(dock([elsewhere]).bottom, viewport.height - account.top + TOAST_GAP_PX);
  assert.match(TOAST_FOOTER_BAR_SELECTOR, /\.sidebar-sync/);
  assert.match(TOAST_FOOTER_BAR_SELECTOR, /\.sidebar-send-queue:not\(\.is-floating\)/);
});

test("the floating sending pill pushes a list toast above it (#152)", () => {
  const off = { top: 44, right: -8, bottom: 800, left: -216 };
  const pill = { top: 736, right: 338, bottom: 788, left: 90 };
  const frame = toastDockFrame(off, null, thread, header, viewport, list, {
    sidebarOpen: false,
    floatingSend: pill,
  });
  assert.equal(frame.place, "list");
  assert.equal(frame.bottom, viewport.height - pill.top + TOAST_GAP_PX);
  const plain = toastDockFrame(off, null, thread, header, viewport, list, { sidebarOpen: false });
  assert.equal(plain.bottom, viewport.height - list.bottom + TOAST_GAP_PX);
  assert.match(TOAST_FLOATING_SEND_SELECTOR, /is-floating\.is-visible/);
});

test("the toast frame animates its bottom offset as bars come and go (#152)", () => {
  const css = readFileSync(join(srcRoot, "index.css"), "utf8");
  assert.match(css, /\.action-toasts \{[\s\S]*?transition:\s*bottom 240ms var\(--ease-out\)/);
  const source = readFileSync(join(srcRoot, "components/ActionToasts.tsx"), "utf8");
  assert.match(source, /TOAST_FOOTER_BAR_SELECTOR/);
  assert.match(source, /TOAST_FLOATING_SEND_SELECTOR/);
  assert.match(source, /obstacles:/);
});
