import assert from "node:assert/strict";
import test from "node:test";
import type { AppUpdateStatus } from "./desktopApi";
import { preferUpdateStatus, sidebarUpdateCard } from "./sidebarUpdate.ts";

const base: AppUpdateStatus = { phase: "idle", version: "0.1.8", current: "0.1.8", packaged: true };
const next = { ...base, version: "0.1.9" };

test("idle, current, and a check with no version stay off the sidebar", () => {
  assert.equal(sidebarUpdateCard(null), null);
  assert.equal(sidebarUpdateCard(base), null);
  assert.equal(sidebarUpdateCard({ ...base, phase: "current" }), null);
  assert.equal(sidebarUpdateCard({ ...base, phase: "checking" }), null);
  assert.equal(sidebarUpdateCard({ ...base, phase: "error", message: "offline" }), null);
});

test("an available update offers Update and no bar", () => {
  const card = sidebarUpdateCard({ ...next, phase: "available" });
  assert.equal(card?.title, "Update available");
  assert.equal(card?.detail, "Version 0.1.9");
  assert.equal(card?.bar, null);
  assert.deepEqual(card?.button, { label: "Update", action: "download" });
});

test("the click shows a bar before the download reports a percent", () => {
  const card = sidebarUpdateCard({ ...next, phase: "available" }, true);
  assert.equal(card?.title, "Updating");
  assert.equal(card?.button, null);
  assert.equal(card?.bar?.fraction, null);
});

test("downloading fills the bar from the reported percent", () => {
  const card = sidebarUpdateCard({
    ...next,
    phase: "downloading",
    percent: 35.6,
    transferred: 42_000_000,
    total: 118_000_000,
    bytesPerSecond: 3_100_000,
  });
  assert.equal(card?.title, "Updating");
  assert.equal(card?.detail, "42 MB of 118 MB · 3.1 MB/s");
  assert.ok(Math.abs((card?.bar?.fraction ?? 0) - 0.356) < 1e-9);
  assert.equal(card?.button, null);
});

test("verifying holds a full bar", () => {
  const card = sidebarUpdateCard({ ...next, phase: "verifying", percent: 100 });
  assert.equal(card?.title, "Verifying");
  assert.equal(card?.bar?.fraction, 1);
});

test("ready offers Restart, and a failed restart keeps the button and the reason", () => {
  const ready = sidebarUpdateCard({ ...next, phase: "ready" });
  assert.equal(ready?.title, "Update ready");
  assert.deepEqual(ready?.button, { label: "Restart", action: "restart" });
  assert.equal(ready?.warn, false);
  const stuck = sidebarUpdateCard({ ...next, phase: "ready", message: "z8l didn't restart." });
  assert.equal(stuck?.detail, "z8l didn't restart.");
  assert.equal(stuck?.warn, true);
  assert.equal(stuck?.button?.action, "restart");
  const clicked = sidebarUpdateCard({ ...next, phase: "ready" }, true);
  assert.equal(clicked?.title, "Restarting");
  assert.equal(clicked?.button, null);
  assert.equal(clicked?.bar?.fraction, null);
});

test("restarting shows a sliding bar and no button", () => {
  const card = sidebarUpdateCard({ ...next, phase: "restarting" });
  assert.equal(card?.title, "Restarting");
  assert.equal(card?.bar?.fraction, null);
  assert.equal(card?.button, null);
});

test("a finished download cannot roll a restart back", () => {
  const ready = { ...next, phase: "ready" as const };
  const restarting = { ...next, phase: "restarting" as const };
  assert.equal(preferUpdateStatus(restarting, ready).phase, "restarting");
  assert.equal(preferUpdateStatus(ready, restarting).phase, "restarting");
  assert.equal(preferUpdateStatus({ ...next, phase: "downloading", percent: 40 }, ready).phase, "ready");
  const noted = { ...ready, message: "z8l didn't restart." };
  assert.equal(preferUpdateStatus(noted, ready).message, "z8l didn't restart.");
  assert.equal(preferUpdateStatus(null, ready).phase, "ready");
});

test("a failed download of a known version offers Retry", () => {
  const card = sidebarUpdateCard({ ...next, phase: "error", message: "sha512 checksum mismatch" });
  assert.equal(card?.title, "Update failed");
  assert.equal(card?.detail, "sha512 checksum mismatch");
  assert.equal(card?.warn, true);
  assert.deepEqual(card?.button, { label: "Retry", action: "download" });
  const pending = sidebarUpdateCard({ ...next, phase: "error", message: "sha512 checksum mismatch" }, true);
  assert.equal(pending?.title, "Updating");
  assert.equal(pending?.button, null);
});
