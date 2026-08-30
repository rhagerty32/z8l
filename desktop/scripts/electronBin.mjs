import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const APP_NAME = "z8l";
const BUNDLE_ID = "app.z8l.desktop";
const COPY_VERSION = "2";

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new Error(`${command} failed${detail ? `: ${detail}` : ""}`);
  }
}

export function resolveElectronBinary(desktopRoot, stockBinary) {
  if (process.platform !== "darwin") return stockBinary;

  const electronApp = path.resolve(stockBinary, "..", "..", "..");
  if (path.basename(electronApp) !== "Electron.app") return stockBinary;

  const dest = path.join(desktopRoot, ".cache", `${APP_NAME}.app`);
  const stampPath = path.join(desktopRoot, ".cache", "electron-app.stamp");
  const plistSrc = path.join(electronApp, "Contents/Info.plist");
  const stamp = `${COPY_VERSION}\n${electronApp}\n${fs.statSync(plistSrc).mtimeMs}`;
  const binary = path.join(dest, "Contents/MacOS/Electron");

  if (fs.existsSync(binary) && fs.existsSync(stampPath) && fs.readFileSync(stampPath, "utf8") === stamp) {
    return binary;
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.rmSync(dest, { recursive: true, force: true });
  run("ditto", [electronApp, dest]);

  const plist = path.join(dest, "Contents/Info.plist");
  run("plutil", ["-replace", "CFBundleName", "-string", APP_NAME, plist]);
  run("plutil", ["-replace", "CFBundleDisplayName", "-string", APP_NAME, plist]);
  run("plutil", ["-replace", "CFBundleIdentifier", "-string", BUNDLE_ID, plist]);
  spawnSync("codesign", ["--force", "--sign", "-", dest], { encoding: "utf8" });

  fs.writeFileSync(stampPath, stamp);
  return binary;
}
