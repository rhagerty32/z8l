import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const APP_NAME = "z8l";
const BUNDLE_ID = "app.z8l.desktop";
const COPY_VERSION = "10";
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
const ICON_SIZES = [
  [16, "icon_16x16.png"],
  [32, "icon_16x16@2x.png"],
  [32, "icon_32x32.png"],
  [64, "icon_32x32@2x.png"],
  [128, "icon_128x128.png"],
  [256, "icon_128x128@2x.png"],
  [256, "icon_256x256.png"],
  [512, "icon_256x256@2x.png"],
  [512, "icon_512x512.png"],
  [1024, "icon_512x512@2x.png"],
];

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new Error(`${command} failed${detail ? `: ${detail}` : ""}`);
  }
}

/** Dock reads this database before the process can call setIcon. A stale row is the old icon. */
function registerBundle(destApp) {
  if (!fs.existsSync(LSREGISTER)) return;
  const result = spawnSync(LSREGISTER, ["-f", "-R", destApp], { encoding: "utf8" });
  if (result.status !== 0) {
    console.warn(`[z8l] lsregister failed: ${(result.stderr || result.stdout || "").trim()}`);
  }
}

/**
 * Icon Services keys the dock glyph by bundle id + version, not by the icns
 * mtime. Replacing the file in place leaves the old glyph until setIcon runs.
 */
function flushDockIconCache() {
  const cacheDir = spawnSync("getconf", ["DARWIN_USER_CACHE_DIR"], { encoding: "utf8" }).stdout.trim();
  if (cacheDir) {
    fs.rmSync(path.join(cacheDir, "com.apple.iconservices"), { recursive: true, force: true });
    fs.rmSync(path.join(cacheDir, "com.apple.iconservicesagent"), { recursive: true, force: true });
    fs.rmSync(path.join(cacheDir, "com.apple.dock.iconcache"), { force: true });
  }
  spawnSync("killall", ["iconservicesagent"]);
  spawnSync("killall", ["Dock"]);
}

function productIconPng(desktopRoot) {
  const dir = path.join(desktopRoot, "..", "Resources", "AppIcons");
  const files = { light: "AppIconLight.png", dark: "AppIconDark.png", clear: "AppIconClear.png" };
  let style = "system";
  try {
    const prefsPath = path.join(os.homedir(), "Library/Application Support/z8l-desktop/prefs.json");
    const prefs = JSON.parse(fs.readFileSync(prefsPath, "utf8"));
    if (prefs.appIcon === "light" || prefs.appIcon === "dark" || prefs.appIcon === "clear" || prefs.appIcon === "system") {
      style = prefs.appIcon;
    }
  } catch {
    /* prefs missing: follow the menu bar appearance */
  }
  if (style === "system") {
    const appearance = spawnSync("defaults", ["read", "-g", "AppleInterfaceStyle"], { encoding: "utf8" });
    style = appearance.stdout.trim() === "Dark" ? "dark" : "light";
  }
  return { style, png: path.join(dir, files[style]) };
}

function installAppIcns(destApp, desktopRoot) {
  const { png } = productIconPng(desktopRoot);
  if (!fs.existsSync(png)) {
    throw new Error(`missing ${png}`);
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-icon-"));
  try {
    const iconset = path.join(work, "z8l.iconset");
    fs.mkdirSync(iconset);
    for (const [px, name] of ICON_SIZES) {
      run("sips", ["-z", String(px), String(px), png, "--out", path.join(iconset, name)]);
    }
    const icns = path.join(work, "z8l.icns");
    run("iconutil", ["-c", "icns", iconset, "-o", icns]);
    const resources = path.join(destApp, "Contents/Resources");
    fs.copyFileSync(icns, path.join(resources, "z8l.icns"));
    fs.copyFileSync(icns, path.join(resources, "electron.icns"));
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

export function resolveElectronBinary(desktopRoot, stockBinary) {
  if (process.platform !== "darwin") return stockBinary;

  const electronApp = path.resolve(stockBinary, "..", "..", "..");
  if (path.basename(electronApp) !== "Electron.app") return stockBinary;

  const dest = path.join(desktopRoot, ".cache", `${APP_NAME}.app`);
  const stampPath = path.join(desktopRoot, ".cache", "electron-app.stamp");
  const plistSrc = path.join(electronApp, "Contents/Info.plist");
  const icon = productIconPng(desktopRoot);
  const iconStamp = `${icon.style}\n${fs.existsSync(icon.png) ? fs.statSync(icon.png).mtimeMs : 0}`;
  const stamp = `${COPY_VERSION}\n${electronApp}\n${fs.statSync(plistSrc).mtimeMs}\n${iconStamp}`;
  const binary = path.join(dest, "Contents/MacOS/Electron");

  if (fs.existsSync(binary) && fs.existsSync(stampPath) && fs.readFileSync(stampPath, "utf8") === stamp) {
    registerBundle(dest);
    return binary;
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.rmSync(dest, { recursive: true, force: true });
  run("ditto", [electronApp, dest]);

  const plist = path.join(dest, "Contents/Info.plist");
  run("plutil", ["-replace", "CFBundleName", "-string", APP_NAME, plist]);
  run("plutil", ["-replace", "CFBundleDisplayName", "-string", APP_NAME, plist]);
  run("plutil", ["-replace", "CFBundleIdentifier", "-string", BUNDLE_ID, plist]);
  try {
    run("plutil", ["-replace", "NSUserNotificationAlertStyle", "-string", "banner", plist]);
  } catch {
    run("plutil", ["-insert", "NSUserNotificationAlertStyle", "-string", "banner", plist]);
  }
  try {
    installAppIcns(dest, desktopRoot);
    run("plutil", ["-replace", "CFBundleIconFile", "-string", "z8l.icns", plist]);
    // New version forces Icon Services to drop the previous dock glyph.
    run("plutil", ["-replace", "CFBundleVersion", "-string", `42.10.1.${COPY_VERSION}`, plist]);
    run("plutil", ["-replace", "CFBundleShortVersionString", "-string", `42.10.1.${COPY_VERSION}`, plist]);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn(`[z8l] could not install app icon into the Electron bundle: ${detail}`);
  }
  // UNUserNotificationCenter refuses linker-signed / unsigned binaries. Ad-hoc
  // (`-`) is enough for local .cache/z8l.app; a Developer ID is not required.
  const signed = spawnSync("codesign", ["--force", "--sign", "-", "--timestamp=none", dest], {
    encoding: "utf8",
  });
  if (signed.status !== 0) {
    console.warn(`[z8l] codesign failed: ${(signed.stderr || signed.stdout || "").trim()}`);
  } else {
    const verify = spawnSync("codesign", ["-dv", dest], { encoding: "utf8" });
    const info = (verify.stderr || verify.stdout || "").trim().split("\n")[0];
    console.log(`[z8l] signed ${dest}${info ? ` (${info})` : ""}`);
  }

  registerBundle(dest);
  flushDockIconCache();
  fs.writeFileSync(stampPath, stamp);
  return binary;
}
