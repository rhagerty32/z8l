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
  createIconApplier,
  parseAppIconStyle,
  resolveAppIconStyle,
  type AppIconStyle,
  type PlatedIcon,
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

test("pinned icons ignore the Mac's appearance; System follows it", () => {
  assert.equal(resolveAppIconStyle("system", false), "light");
  assert.equal(resolveAppIconStyle("system", true), "dark");
  for (const pinned of ["light", "dark", "clear"] as const) {
    assert.equal(resolveAppIconStyle(pinned, false), pinned);
    assert.equal(resolveAppIconStyle(pinned, true), pinned);
  }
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
  const calls: PlatedIcon[] = [];
  const dock = createIconApplier((icon) => {
    calls.push(icon);
    return true;
  });
  assert.equal(dock.apply("dark"), true); // pre-ready launch call
  assert.equal(dock.apply("dark"), false); // nativeTheme "updated" with no real change
  assert.equal(dock.apply("dark"), false);
  assert.equal(dock.apply("dark", { force: true }), true); // whenReady re-assert
  assert.equal(dock.apply("clear"), true); // user picks Clear
  assert.deepEqual(calls, ["dark", "dark", "clear"]);
  assert.equal(dock.current(), "clear");
});

test("a failed Dock update is retried on the next call", () => {
  let ready = false;
  const calls: PlatedIcon[] = [];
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
