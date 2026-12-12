import assert from "node:assert/strict";
import test from "node:test";
import type { AppUpdateStatus } from "./desktopApi";
import { downloadingNote, formatBytes, formatRate, updateRowView } from "./updateRow.ts";

const base: AppUpdateStatus = { phase: "idle", version: "0.1.8", current: "0.1.8", packaged: true };

test("bytes and rates read like Finder", () => {
  assert.equal(formatBytes(42_000_000), "42 MB");
  assert.equal(formatBytes(118_400_000), "118 MB");
  assert.equal(formatBytes(1_500_000_000), "1.5 GB");
  assert.equal(formatBytes(840_000), "840 KB");
  assert.equal(formatBytes(7_250_000), "7.3 MB");
  assert.equal(formatBytes(0), "0 KB");
  assert.equal(formatRate(3_100_000), "3.1 MB/s");
  assert.equal(formatRate(12_400_000), "12 MB/s");
  assert.equal(formatRate(640_000), "640 KB/s");
  assert.equal(formatRate(0), "");
});

test("downloading shows version, size and speed", () => {
  const status = { ...base, phase: "downloading" as const, version: "0.1.9", percent: 35.6, transferred: 42_000_000, total: 118_000_000, bytesPerSecond: 3_100_000 };
  assert.equal(downloadingNote(status), "Downloading 0.1.9 · 42 MB of 118 MB · 3.1 MB/s");
  const view = updateRowView(status);
  assert.equal(view.note, "Downloading 0.1.9 · 42 MB of 118 MB · 3.1 MB/s");
  assert.ok(Math.abs((view.bar?.fraction ?? 0) - 0.356) < 1e-9);
  assert.deepEqual(view.button, { label: "Downloading…", action: null, primary: false, disabled: true });
});

test("downloading with no numbers yet still says what it is doing", () => {
  const view = updateRowView({ ...base, phase: "downloading", version: "0.1.9", percent: 0 });
  assert.equal(view.note, "Downloading 0.1.9 · 0%");
  assert.equal(view.bar?.fraction, 0);
});

test("never says Installing while it is still downloading", () => {
  for (const phase of ["checking", "downloading", "verifying"] as const) {
    const view = updateRowView({ ...base, phase, version: "0.1.9", percent: 10 });
    assert.doesNotMatch(view.note, /installing/i, phase);
  }
});

test("verifying holds a full bar and no button action", () => {
  const view = updateRowView({ ...base, phase: "verifying", version: "0.1.9", percent: 100 });
  assert.equal(view.note, "Verifying 0.1.9…");
  assert.equal(view.bar?.fraction, 1);
  assert.equal(view.button.action, null);
});

test("an update that is found but not downloaded offers Update", () => {
  const view = updateRowView({ ...base, phase: "available", version: "0.1.9" });
  assert.equal(view.note, "Version 0.1.9 is available");
  assert.deepEqual(view.button, { label: "Update", action: "check", primary: true, disabled: false });
  assert.equal(view.bar, null);
  assert.equal(updateRowView({ ...base, phase: "available", version: "0.1.9" }, true).note, "Checking for updates…");
});

test("ready offers Restart to update as the primary button", () => {
  const view = updateRowView({ ...base, phase: "ready", version: "0.1.9" });
  assert.equal(view.button.label, "Restart to update");
  assert.equal(view.button.action, "install");
  assert.equal(view.button.primary, true);
  assert.equal(view.button.disabled, false);
  assert.equal(view.bar, null);
});

test("a restart that did not happen keeps the button and explains", () => {
  const view = updateRowView({ ...base, phase: "ready", version: "0.1.9", message: "z8l didn't restart." });
  assert.equal(view.note, "z8l didn't restart.");
  assert.equal(view.warn, true);
  assert.equal(view.button.action, "install");
});

test("restarting disables the button and shows an indeterminate bar", () => {
  const view = updateRowView({ ...base, phase: "restarting", version: "0.1.9" });
  assert.equal(view.button.disabled, true);
  assert.equal(view.bar?.fraction, null);
});

test("error shows the message and a Retry that checks again", () => {
  const view = updateRowView({ ...base, phase: "error", message: "net::ERR_INTERNET_DISCONNECTED" });
  assert.equal(view.note, "net::ERR_INTERNET_DISCONNECTED");
  assert.equal(view.warn, true);
  assert.deepEqual(view.button, { label: "Retry", action: "check", primary: false, disabled: false });
});

test("current and idle", () => {
  assert.equal(updateRowView({ ...base, phase: "current" }).note, "z8l is up to date · Version 0.1.8");
  assert.equal(updateRowView(base).note, "Version 0.1.8");
  assert.equal(updateRowView(base).button.action, "check");
});

test("dev builds can't check", () => {
  const view = updateRowView({ ...base, packaged: false });
  assert.equal(view.note, "Release builds can update from GitHub");
  assert.equal(view.button.disabled, true);
  assert.equal(updateRowView(null).button.disabled, true);
});

test("pending click reads as checking until a status says otherwise", () => {
  assert.equal(updateRowView(base, true).note, "Checking for updates…");
  assert.equal(updateRowView({ ...base, phase: "error", message: "x" }, true).button.label, "Checking…");
  assert.equal(updateRowView({ ...base, phase: "downloading", version: "0.1.9", percent: 5 }, true).bar?.fraction, 0.05);
});
