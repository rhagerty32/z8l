import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  APP_ICON_ARG_PREFIX,
  appIconArg,
  appIconFromArgv,
  bundleIconAction,
  bundlePathFromExecPath,
  createIconApplier,
  parseAppIconStyle,
  quitBundleIconAction,
  resolveAppIconStyle,
  type AppIconStyle,
  type AppIconTarget,
} from "./appIconChoice.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const STYLES: AppIconStyle[] = ["system", "light", "dark", "clear"];

test("saved choices survive a reload of prefs.json; junk falls back to System", () => {
  for (const style of STYLES) {
    // Same path prefsStore.load takes: JSON on disk, then parse.
    const reloaded = JSON.parse(JSON.stringify({ appIcon: style })) as { appIcon: unknown };
    assert.equal(parseAppIconStyle(reloaded.appIcon), style);
  }
  for (const junk of [undefined, null, "", "Dark", "tinted", 3, {}]) {
    assert.equal(parseAppIconStyle(junk), "system");
  }
});

test("Light and Dark ignore the Mac's appearance; Clear and System follow it", () => {
  for (const pinned of ["light", "dark"] as const) {
    assert.equal(resolveAppIconStyle(pinned, false), pinned);
    assert.equal(resolveAppIconStyle(pinned, true), pinned);
    assert.equal(resolveAppIconStyle(pinned, true, { layeredIcon: true }), pinned);
  }
  // Clear ships as Brynn's Clear Light and Clear Dark.
  assert.equal(resolveAppIconStyle("clear", false), "clear-light");
  assert.equal(resolveAppIconStyle("clear", true), "clear-dark");
  assert.equal(resolveAppIconStyle("clear", true, { layeredIcon: true }), "clear-dark");
});

test("System is the layered icon when the app has one, and a Light or Dark picture when it doesn't", () => {
  assert.equal(resolveAppIconStyle("system", false, { layeredIcon: true }), "system");
  assert.equal(resolveAppIconStyle("system", true, { layeredIcon: true }), "system");
  assert.equal(resolveAppIconStyle("system", false), "light");
  assert.equal(resolveAppIconStyle("system", true), "dark");
});

test("the app folder is found three levels above the executable, not two", () => {
  assert.equal(bundlePathFromExecPath("/Applications/z8l.app/Contents/MacOS/z8l"), "/Applications/z8l.app");
  assert.equal(
    bundlePathFromExecPath("/Users/ryan/My Apps/z8l.app/Contents/MacOS/z8l"),
    "/Users/ryan/My Apps/z8l.app",
  );
  // dev Electron and a bare binary are not "z8l.app" installs we should touch from here
  assert.equal(
    bundlePathFromExecPath("/x/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"),
    "/x/node_modules/electron/dist/Electron.app",
  );
  for (const none of ["/usr/local/bin/node", "/Applications/z8l.app/Contents", "/Applications/z8l.app/Contents/MacOS/", "", "z8l"]) {
    assert.equal(bundlePathFromExecPath(none), null);
  }
  // Regression: path.resolve(execPath, "..", "..") is Contents, which never ends in ".app".
  const wrong = path.resolve("/Applications/z8l.app/Contents/MacOS/z8l", "..", "..");
  assert.equal(wrong.endsWith(".app"), false);
  assert.notEqual(bundlePathFromExecPath("/Applications/z8l.app/Contents/MacOS/z8l"), wrong);
});

test("the app's own icon is written when missing or stale, and removed for System", () => {
  // First launch after the pick, and after an update swapped in a fresh bundle (no icon file).
  assert.equal(bundleIconAction({ target: "dark", written: null, hasCustomIcon: false }), "write");
  assert.equal(bundleIconAction({ target: "dark", written: "dark", hasCustomIcon: false }), "write");
  // Nothing to do when what we wrote is still there.
  assert.equal(bundleIconAction({ target: "dark", written: "dark", hasCustomIcon: true }), "none");
  // A different pick, or Clear flipping with the Mac's mode, rewrites it.
  assert.equal(bundleIconAction({ target: "light", written: "dark", hasCustomIcon: true }), "write");
  assert.equal(bundleIconAction({ target: "clear-dark", written: "clear-light", hasCustomIcon: true }), "write");
  // System lets macOS draw the layered icon, so any picture on the app has to go.
  assert.equal(bundleIconAction({ target: "system", written: "dark", hasCustomIcon: true }), "clear");
  assert.equal(bundleIconAction({ target: "system", written: null, hasCustomIcon: true }), "clear");
  assert.equal(bundleIconAction({ target: "system", written: "system", hasCustomIcon: false }), "none");
});

test("a normal quit re-checks the icon on the app and asks macOS to re-read it", () => {
  // The common case: the pick is on the app. The Dock still has to be told, or it keeps its cached default.
  assert.equal(quitBundleIconAction({ target: "dark", hasCustomIcon: true, stagedUpdate: false }), "refresh");
  assert.equal(quitBundleIconAction({ target: "clear-light", hasCustomIcon: true, stagedUpdate: false }), "refresh");
  // The file went missing while z8l ran: put it back before the Dock redraws.
  assert.equal(quitBundleIconAction({ target: "dark", hasCustomIcon: false, stagedUpdate: false }), "write");
  // System has no file, and an update swap needs the plain signed bundle.
  assert.equal(quitBundleIconAction({ target: "system", hasCustomIcon: false, stagedUpdate: false }), "skip");
  assert.equal(quitBundleIconAction({ target: "system", hasCustomIcon: true, stagedUpdate: false }), "skip");
  assert.equal(quitBundleIconAction({ target: "dark", hasCustomIcon: true, stagedUpdate: true }), "skip");
  assert.equal(quitBundleIconAction({ target: "dark", hasCustomIcon: false, stagedUpdate: true }), "skip");
});

test("the helper tells macOS about every icon change, and the app loads that call", () => {
  const swift = fs.readFileSync(path.join(here, "..", "helpers", "AppIcon.swift"), "utf8");
  const ts = fs.readFileSync(path.join(here, "..", "electron", "appIcon.ts"), "utf8");
  assert.match(swift, /@_cdecl\("z8l_refresh_bundle_icon"\)/);
  // setIcon and the clear both go through the refresh, not just the standalone call.
  assert.equal((swift.match(/refreshIconCaches\(bundle\)/g) ?? []).length, 3);
  assert.match(swift, /noteFileSystemChanged/);
  assert.match(ts, /z8l_refresh_bundle_icon\(const char \*bundle\)/);
});

test("the window launch argument round-trips every choice", () => {
  for (const style of STYLES) {
    assert.equal(appIconArg(style), `${APP_ICON_ARG_PREFIX}${style}`);
    assert.equal(appIconFromArgv(["/path/Electron", "--type=renderer", appIconArg(style)]), style);
  }
  assert.equal(appIconFromArgv(["--type=renderer"]), null);
  assert.equal(appIconFromArgv([`${APP_ICON_ARG_PREFIX}purple`]), null);
  // The last one wins if Chromium ever repeats it.
  assert.equal(appIconFromArgv([appIconArg("light"), appIconArg("clear")]), "clear");
});

test("the Dock is only touched when the resolved icon changes", () => {
  const calls: AppIconTarget[] = [];
  const dock = createIconApplier((icon) => {
    calls.push(icon);
    return true;
  });
  assert.equal(dock.apply("dark"), true); // pre-ready launch call
  assert.equal(dock.apply("dark"), false); // nativeTheme "updated" with no real change
  assert.equal(dock.apply("dark"), false);
  assert.equal(dock.apply("dark", { force: true }), true); // whenReady re-assert
  assert.equal(dock.apply("clear-dark"), true); // user picks Clear
  assert.equal(dock.apply("clear-light"), true); // the Mac switches to light mode
  assert.equal(dock.apply("system"), true); // user picks System
  assert.deepEqual(calls, ["dark", "dark", "clear-dark", "clear-light", "system"]);
  assert.equal(dock.current(), "system");
});

test("a failed Dock update is retried on the next call", () => {
  let ready = false;
  const calls: AppIconTarget[] = [];
  const dock = createIconApplier((icon) => {
    calls.push(icon);
    return ready;
  });
  assert.equal(dock.apply("dark"), false);
  assert.equal(dock.current(), null);
  ready = true;
  assert.equal(dock.apply("dark"), true);
  assert.deepEqual(calls, ["dark", "dark"]);
});

function loadPreload(argv: string[]): Record<string, unknown> {
  const source = fs.readFileSync(path.join(here, "..", "electron", "preload.cjs"), "utf8");
  let exposed: Record<string, unknown> = {};
  const electronStub = {
    contextBridge: {
      exposeInMainWorld: (_key: string, api: Record<string, unknown>) => {
        exposed = api;
      },
    },
    ipcRenderer: { invoke: () => Promise.resolve(), send: () => {}, on: () => {}, removeListener: () => {} },
    webUtils: { getPathForFile: () => "" },
  };
  const sandbox = {
    require: (name: string) => {
      if (name === "electron") return electronStub;
      throw new Error(`preload required ${name}`);
    },
    process: { platform: "darwin", argv },
    window: { addEventListener: () => {} },
    document: { documentElement: { dataset: {}, classList: { add: () => {} } } },
    console,
  };
  vm.runInNewContext(source, sandbox, { filename: "preload.cjs" });
  return exposed;
}

test("preload hands Settings the saved choice from main's launch argument", () => {
  for (const style of STYLES) {
    const api = loadPreload(["/Electron Helper (Renderer)", "--type=renderer", appIconArg(style)]);
    assert.equal(api.initialAppIcon, style);
  }
  assert.equal(loadPreload(["--type=renderer"]).initialAppIcon, null);
  assert.equal(loadPreload([`${APP_ICON_ARG_PREFIX}nope`]).initialAppIcon, null);
});
