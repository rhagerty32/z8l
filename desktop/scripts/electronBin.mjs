import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const APP_NAME = "z8l";
const BUNDLE_ID = "app.z8l.desktop";
const TEAM_ID = "Y334ZZ5CZ4";
const COPY_VERSION = "13";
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
  const files = {
    light: "AppIconLight.png",
    dark: "AppIconDark.png",
    "clear-light": "AppIconClearLight.png",
    "clear-dark": "AppIconClearDark.png",
  };
  let style = "system";
  try {
    const prefsPath = path.join(os.homedir(), "Library/Application Support/z8l-desktop-dev/prefs.json");
    const prefs = JSON.parse(fs.readFileSync(prefsPath, "utf8"));
    if (prefs.appIcon === "light" || prefs.appIcon === "dark" || prefs.appIcon === "clear" || prefs.appIcon === "system") {
      style = prefs.appIcon;
    }
  } catch {
    /* prefs missing: follow the menu bar appearance */
  }
  if (style === "system" || style === "clear") {
    const appearance = spawnSync("defaults", ["read", "-g", "AppleInterfaceStyle"], { encoding: "utf8" });
    const dark = appearance.stdout.trim() === "Dark";
    style = style === "clear" ? (dark ? "clear-dark" : "clear-light") : dark ? "dark" : "light";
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

function certificateTeam(name) {
  const pem = spawnSync("security", ["find-certificate", "-c", name, "-p"], { encoding: "utf8" });
  if (pem.status !== 0 || !pem.stdout) return "";
  const subject = spawnSync("openssl", ["x509", "-noout", "-subject", "-nameopt", "RFC2253"], {
    input: pem.stdout,
    encoding: "utf8",
  });
  const match = (subject.stdout || "").match(/OU=([A-Z0-9]+)/);
  return match ? match[1] : "";
}

/** Developer ID when it is installed, otherwise the team's Apple Development cert. Ad-hoc if neither is. */
function signingIdentity() {
  const listed = spawnSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding: "utf8" });
  const names = [...(listed.stdout || "").matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  const onTeam = names.filter((name) => certificateTeam(name) === TEAM_ID);
  return (
    onTeam.find((name) => name.startsWith("Developer ID Application:")) ||
    onTeam.find((name) => name.startsWith("Apple Development:")) ||
    "-"
  );
}

function signDevBundle(dest, desktopRoot) {
  const profile = path.join(desktopRoot, "packaging/embedded.provisionprofile");
  const identity = fs.existsSync(profile) ? signingIdentity() : "-";
  const signAdHoc = () =>
    spawnSync("codesign", ["--deep", "--force", "--sign", "-", "--timestamp=none", dest], { encoding: "utf8" });
  if (identity.startsWith("Developer ID Application:")) {
    console.log("[z8l] signing for push. The first time takes a few minutes.");
    const pushed = spawnSync(process.execPath, [path.join(desktopRoot, "scripts/sign-dev-app.mjs"), dest, identity, profile], {
      cwd: desktopRoot,
      encoding: "utf8",
    });
    if (pushed.status === 0) {
      console.log(`[z8l] signed ${dest} for push as ${identity}`);
      return "push";
    }
    console.warn(
      `[z8l] push signing failed, using an ad-hoc signature: ${(pushed.stderr || pushed.stdout || "").trim()}`,
    );
  }
  const signed = signAdHoc();
  if (signed.status !== 0) {
    console.warn(`[z8l] codesign failed: ${(signed.stderr || signed.stdout || "").trim()}`);
    return "adhoc-failed";
  }
  console.log(`[z8l] signed ${dest} ad-hoc`);
  return "adhoc";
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
  const profilePath = path.join(desktopRoot, "packaging/embedded.provisionprofile");
  const wantPush = fs.existsSync(profilePath);
  const profileStamp = wantPush ? String(fs.statSync(profilePath).mtimeMs) : "none";
  const stamp = `${COPY_VERSION}\n${wantPush ? "push" : "adhoc"}\n${profileStamp}\n${electronApp}\n${fs.statSync(plistSrc).mtimeMs}\n${iconStamp}`;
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
  const micUsage = "z8l uses the microphone to dictate into a message. Speech stays on this Mac.";
  try {
    run("plutil", ["-replace", "NSMicrophoneUsageDescription", "-string", micUsage, plist]);
  } catch {
    run("plutil", ["-insert", "NSMicrophoneUsageDescription", "-string", micUsage, plist]);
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
  // The provisioning profile signs this copy for Apple push. Later launches reuse it.
  const signedAs = signDevBundle(dest, desktopRoot);

  registerBundle(dest);
  flushDockIconCache();
  fs.writeFileSync(stampPath, !wantPush || signedAs === "push" ? stamp : `${stamp}\nretry`);
  return binary;
}

const LSOF = "/usr/sbin/lsof";

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * PIDs whose executable is this Electron binary.
 * After LaunchServices starts the copy, macOS shows the process as `z8l`,
 * so matching argv against the binary path finds nothing.
 */
export function pidsForElectronBinary(binary) {
  if (!binary || process.platform !== "darwin" || !fs.existsSync(LSOF)) return [];
  const result = spawnSync(LSOF, ["-a", "-d", "txt", "-t", binary], { encoding: "utf8" });
  const pids = [];
  for (const token of (result.stdout || "").trim().split(/\s+/)) {
    const pid = Number(token);
    if (Number.isInteger(pid) && pid > 1) pids.push(pid);
  }
  return [...new Set(pids)];
}

export function signalElectronBinary(binary, signal = "SIGTERM") {
  let hit = false;
  for (const pid of pidsForElectronBinary(binary)) {
    try {
      process.kill(pid, signal);
      hit = true;
    } catch {
      /* already gone */
    }
  }
  return hit;
}

function waitForElectronBinaryExit(binary, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pidsForElectronBinary(binary).length === 0) return true;
    sleepMs(50);
  }
  return pidsForElectronBinary(binary).length === 0;
}

/**
 * Stop every process running this binary. `open -n` always starts another
 * copy, so a leftover instance becomes a second Dock icon.
 */
export function stopElectronBinary(binary, { termMs = 1500 } = {}) {
  if (pidsForElectronBinary(binary).length === 0) return true;
  signalElectronBinary(binary, "SIGTERM");
  if (waitForElectronBinaryExit(binary, termMs)) return true;
  signalElectronBinary(binary, "SIGKILL");
  return waitForElectronBinaryExit(binary, 1000);
}

/**
 * Launch the dev app through LaunchServices instead of exec-ing the binary.
 *
 * TCC attributes privacy prompts (microphone) to the *responsible process*.
 * Exec-ed from a terminal, that is the terminal app — which cannot prompt
 * for z8l, so askForMediaAccess resolves false with no prompt and the
 * status stays not-determined even though z8l.app is toggled on in Privacy
 * settings. Launched via `open`, the responsible process is z8l.app itself:
 * the existing grant applies and prompts appear as z8l.
 *
 * Returns a ChildProcess-like handle for the `open -W` waiter; kill() is
 * redirected at the app binary since killing `open` would orphan the app.
 * App stdout/stderr land in .cache/electron.log and are tailed to ours.
 */
export function spawnElectron(binary, args, { cwd, env } = {}) {
  const marker = ".app/Contents/MacOS/";
  const at = binary.indexOf(marker);
  if (process.platform !== "darwin" || at === -1) {
    return spawn(binary, args, { cwd, stdio: "inherit", env });
  }
  const appPath = binary.slice(0, at + ".app".length);
  const logPath = path.join(path.dirname(path.dirname(appPath)), "electron.log");
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.writeFileSync(logPath, "");
  const passEnv = {};
  for (const [key, value] of Object.entries(env || {})) {
    if (/^(VITE_|Z8L_)/.test(key) || ["PATH", "HOME", "USER", "LANG", "TMPDIR", "SHELL", "NODE_ENV"].includes(key)) {
      passEnv[key] = value;
    }
  }
  // `open -n` is required so this bundle starts even when /Applications/z8l.app
  // is already running. Stop leftovers of THIS binary first, or each launch
  // adds another Dock icon.
  stopElectronBinary(binary);
  const openArgs = ["-W", "-n", "--stdout", logPath, "--stderr", logPath];
  for (const [key, value] of Object.entries(passEnv)) openArgs.push("--env", `${key}=${value}`);
  openArgs.push("-a", appPath, "--args", ...args.map((a) => (a === "." ? cwd : a)));
  const child = spawn("open", openArgs, { cwd, stdio: "inherit" });
  // Tail the app log so dev output still lands in this terminal.
  let offset = 0;
  const tail = setInterval(() => {
    try {
      const size = fs.statSync(logPath).size;
      if (size < offset) offset = 0;
      if (size > offset) {
        const fd = fs.openSync(logPath, "r");
        const buf = Buffer.alloc(size - offset);
        fs.readSync(fd, buf, 0, buf.length, offset);
        fs.closeSync(fd);
        offset = size;
        process.stdout.write(buf);
      }
    } catch { /* log rotated/gone */ }
  }, 250);
  child.on("exit", () => clearInterval(tail));
  const kill = child.kill.bind(child);
  child.kill = (signal = "SIGTERM") => {
    const hit = signalElectronBinary(binary, signal === "SIGKILL" ? "SIGKILL" : "SIGTERM");
    if (!hit) return kill(signal);
    return true;
  };
  return child;
}
