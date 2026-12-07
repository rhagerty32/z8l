import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { armUpdateQuit, closeShouldHide, disarmUpdateQuit, isQuitting, markQuitting, resetQuitState } from "./quitState.js";

beforeEach(() => resetQuitState());

test("the red button hides z8l on macOS while it is running normally", () => {
  assert.equal(closeShouldHide("darwin"), true);
  assert.equal(closeShouldHide("linux"), false);
  assert.equal(closeShouldHide("win32"), false);
});

test("Restart to update lets the windows really close", () => {
  armUpdateQuit();
  assert.equal(isQuitting(), true);
  assert.equal(closeShouldHide("darwin"), false);
});

test("a failed restart goes back to hiding", () => {
  armUpdateQuit();
  disarmUpdateQuit();
  assert.equal(closeShouldHide("darwin"), true);
});

test("once Quit has started, disarming cannot undo it", () => {
  armUpdateQuit();
  markQuitting();
  disarmUpdateQuit();
  assert.equal(closeShouldHide("darwin"), false);
});
