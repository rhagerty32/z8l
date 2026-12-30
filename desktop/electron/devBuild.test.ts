import assert from "node:assert/strict";
import test from "node:test";
import { chromiumDataFolder, desktopDataFolder, DEV_BUILD_ARG, devBuildFromArgv, isDevBuild } from "./devBuild.js";

test("local launches are dev builds and packaged launches are not", () => {
  assert.equal(isDevBuild({ isPackaged: false }), true);
  assert.equal(isDevBuild({ isPackaged: true, defaultApp: true }), true);
  assert.equal(isDevBuild({ isPackaged: true }), false);
});

test("the renderer reads the local-build flag from its launch arguments", () => {
  assert.equal(devBuildFromArgv(["electron", "."]), false);
  assert.equal(devBuildFromArgv(["electron", ".", DEV_BUILD_ARG]), true);
});

test("dev builds keep their own data folders", () => {
  assert.equal(desktopDataFolder(true), "z8l-desktop-dev");
  assert.equal(desktopDataFolder(false), "z8l-desktop");
  assert.equal(chromiumDataFolder(true), "z8l-dev");
  assert.equal(chromiumDataFolder(false), "z8l");
});
