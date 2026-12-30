import { app, BrowserWindow, nativeImage, systemPreferences, type NativeImage } from "electron";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import {
  bundleIconAction,
  bundlePathFromExecPath,
  createIconApplier,
  quitBundleIconAction,
  isAppIconStyle,
  resolveAppIconStyle,
  type AppIconStyle,
  type AppIconTarget,
  type PlatedIcon,
} from "./appIconChoice.js";
import { bundledAppIcon, helperBinary } from "./config.js";
import { prefsStore } from "./mailStore.js";
import { stampDevBadge } from "./devBadge.js";
import { isDevBuild } from "./devBuild.js";

export type { AppIconStyle };
export { isAppIconStyle };

const FILES: Record<PlatedIcon, string> = {
  light: "AppIconLight.png",
  dark: "AppIconDark.png",
  "clear-light": "AppIconClearLight.png",
  "clear-dark": "AppIconClearDark.png",
};

/** Mac appearance, not the in-app light/dark override. */
export function deviceIsDark(): boolean {
  if (process.platform === "darwin") {
    try {
      return systemPreferences.getUserDefault("AppleInterfaceStyle", "string") === "Dark";
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Packaged Mac builds carry the layered icon (Assets.car, compiled from z8l.icon). macOS draws it in
 * the Mac's icon style, even while z8l is quit, so System needs no picture of its own.
 */
export function hasLayeredIcon(): boolean {
  if (process.platform !== "darwin" || !app.isPackaged) return false;
  return fs.existsSync(path.join(process.resourcesPath, "Assets.car"));
}

export function resolvedAppIconStyle(style: AppIconStyle = prefsStore.load().appIcon): AppIconTarget {
  return resolveAppIconStyle(style, deviceIsDark(), { layeredIcon: hasLayeredIcon() });
}

export function appIconPath(icon: PlatedIcon): string {
  return bundledAppIcon(FILES[icon]);
}

function loadPlatedIcon(icon: PlatedIcon): NativeImage | undefined {
  const file = appIconPath(icon);
  if (!file || !fs.existsSync(file)) return undefined;
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) return undefined;
  // Brand icons are already composed on the 1024 Apple icon grid.
  if (!isDevBuild({ isPackaged: app.isPackaged, defaultApp: process.defaultApp })) return image;
  const size = image.getSize();
  const stamped = stampDevBadge(image.toBitmap(), size.width, size.height);
  return nativeImage.createFromBitmap(stamped, size);
}

/** The picture for windows on Windows and Linux, and for the Dock when there is no layered icon. */
export function loadAppIcon(style: AppIconStyle): NativeImage | undefined {
  const target = resolveAppIconStyle(style, deviceIsDark());
  return loadPlatedIcon(target === "system" ? "light" : target);
}

type IconLib = {
  setFileIcon: (bundle: string, image: string) => number;
  clearFileIcon: (bundle: string) => number;
  resetDockTile: () => number;
  refreshBundleIcon: (bundle: string) => number;
};

let iconLib: IconLib | null | undefined;

function optionalFunc(
  lib: { func: (definition: string) => (...args: unknown[]) => number },
  definition: string,
): IconLib["refreshBundleIcon"] | null {
  try {
    return lib.func(definition) as IconLib["refreshBundleIcon"];
  } catch {
    return null;
  }
}

function fileIconLibrary(): IconLib | null {
  if (iconLib !== undefined) return iconLib;
  iconLib = null;
  if (process.platform !== "darwin") return iconLib;
  const file = helperBinary("libz8l_app_icon.dylib");
  if (!file || !fs.existsSync(file)) return iconLib;
  try {
    const require = createRequire(import.meta.url);
    const koffi = require("koffi") as { load: (file: string) => { func: (definition: string) => (...args: unknown[]) => number } };
    const lib = koffi.load(file);
    iconLib = {
      setFileIcon: lib.func("int z8l_set_dock_file_icon(const char *bundle, const char *image)") as IconLib["setFileIcon"],
      clearFileIcon: lib.func("int z8l_clear_dock_file_icon(const char *bundle)") as IconLib["clearFileIcon"],
      resetDockTile: lib.func("int z8l_reset_dock_tile()") as IconLib["resetDockTile"],
      // A helper built before this call existed still loads. It just can't ask macOS to re-read the icon.
      refreshBundleIcon: optionalFunc(lib, "int z8l_refresh_bundle_icon(const char *bundle)") ?? (() => 1),
    };
  } catch (error) {
    console.warn("[z8l] app icon helper not loaded", error);
  }
  return iconLib;
}

/** Whether the pick is on the app bundle, so it shows while z8l is quit. Settings words its note from this. */
export type BundleIconState = "unknown" | "saved" | "unavailable" | "failed";
let bundleIconState: BundleIconState = "unknown";

export function appIconPersists(): boolean {
  return bundleIconState === "saved";
}

/**
 * `dock.setIcon` disappears when the process exits, so the Dock falls back to the icon baked into
 * the app. The fix is to put the same picture on the bundle (NSWorkspace setIcon, the same thing as
 * pasting an icon in Finder's Get Info). macOS stores it in an `Icon\r` file at the top of the .app,
 * beside Contents, so the signature, notarization and Gatekeeper are untouched, and the updater
 * only checks the incoming build. An update swaps the whole .app and drops it, so it is written
 * again at launch whenever it is missing. System removes it so macOS shows the layered icon.
 */
function rememberBundleIcon(target: AppIconTarget): void {
  if (!app.isPackaged || process.platform !== "darwin" || process.env.Z8L_NO_BUNDLE_ICON === "1") {
    bundleIconState = "unavailable";
    return;
  }
  const bundle = bundlePathFromExecPath(process.execPath);
  const lib = fileIconLibrary();
  if (!bundle || !lib) {
    bundleIconState = "unavailable";
    return;
  }
  const prefix = `${bundle}|${app.getVersion()}|`;
  const marker = prefsStore.load().appIconWritten;
  const action = bundleIconAction({
    target,
    written: marker?.startsWith(prefix) ? marker.slice(prefix.length) : null,
    hasCustomIcon: fs.existsSync(path.join(bundle, "Icon\r")),
  });
  try {
    if (action === "none") {
      bundleIconState = "saved";
      // Nothing to write, but the Dock may still hold the cached default icon from before this launch.
      if (target !== "system") refreshBundleIconOnce(bundle, lib);
      return;
    }
    let status: number;
    if (action === "clear" || target === "system") {
      status = lib.clearFileIcon(bundle);
    } else {
      const image = appIconPath(target);
      status = image && fs.existsSync(image) ? lib.setFileIcon(bundle, image) : 2;
    }
    if (status === 0) {
      bundleIconState = "saved";
      prefsStore.save({ appIconWritten: `${prefix}${target}` });
    } else {
      bundleIconState = "failed";
      console.warn("[z8l] app icon not saved on the app", { status });
    }
  } catch (error) {
    bundleIconState = "failed";
    console.warn("[z8l] app icon not saved on the app", error);
  }
}

let bundleIconRefreshed = false;

/** Once per launch: ask macOS to re-read the bundle's icon, so the Dock stops showing a stale cached one. */
function refreshBundleIconOnce(bundle: string, lib: IconLib): void {
  if (bundleIconRefreshed) return;
  bundleIconRefreshed = true;
  try {
    lib.refreshBundleIcon(bundle);
  } catch (error) {
    console.warn("[z8l] bundle icon refresh skipped", error);
  }
}

let bundleIconReleased = false;

/**
 * Called right before an update swaps the .app (Restart to update, or a normal quit with an update
 * downloaded). The custom icon lives in an `Icon\r` file in the bundle root. Squirrel.Mac replaces the
 * whole bundle, so that file is lost anyway, and taking it off first means the swap only ever sees the
 * plain signed bundle. The new version writes it again at launch (`rememberBundleIcon`: a missing file,
 * or a different app version in the marker, always means write). Never throws.
 */
export function releaseBundleIconForUpdate(): void {
  if (bundleIconReleased) return;
  if (!app.isPackaged || process.platform !== "darwin" || process.env.Z8L_NO_BUNDLE_ICON === "1") return;
  try {
    const bundle = bundlePathFromExecPath(process.execPath);
    const lib = fileIconLibrary();
    if (!bundle || !lib || !fs.existsSync(path.join(bundle, "Icon\r"))) return;
    if (lib.clearFileIcon(bundle) === 0) bundleIconReleased = true;
  } catch (error) {
    console.warn("[z8l] bundle icon not released before update", error);
  }
}

/**
 * A normal quit: make sure the pick is still on the app bundle, and ask macOS to re-read it, so the Dock
 * tile that stays behind is drawn from it and not from a cached default icon. Does nothing for System
 * or when an update is about to swap the bundle. Never throws.
 */
export function keepBundleIconOnQuit(options: { stagedUpdate: boolean }): void {
  if (!app.isPackaged || process.platform !== "darwin" || process.env.Z8L_NO_BUNDLE_ICON === "1") return;
  try {
    const bundle = bundlePathFromExecPath(process.execPath);
    const lib = fileIconLibrary();
    if (!bundle || !lib || bundleIconReleased) return;
    const target = resolvedAppIconStyle();
    const action = quitBundleIconAction({
      target,
      hasCustomIcon: fs.existsSync(path.join(bundle, "Icon\r")),
      stagedUpdate: options.stagedUpdate,
    });
    if (action === "skip") return;
    if (action === "write") {
      const image = target === "system" ? "" : appIconPath(target);
      if (!image || !fs.existsSync(image) || lib.setFileIcon(bundle, image) !== 0) return;
      bundleIconRefreshed = true; // setFileIcon already refreshed
      return;
    }
    bundleIconRefreshed = false;
    refreshBundleIconOnce(bundle, lib);
  } catch (error) {
    console.warn("[z8l] bundle icon not kept on quit", error);
  }
}

/** The restart did not happen and z8l keeps running: put the custom icon back on the bundle. */
export function restoreBundleIconAfterFailedUpdate(): void {
  if (!bundleIconReleased) return;
  bundleIconReleased = false;
  try {
    applyDockIcon(undefined, { force: true });
  } catch (error) {
    console.warn("[z8l] bundle icon not restored", error);
  }
}

let dockHoldsPicture = false;

function paintDockIcon(target: AppIconTarget): boolean {
  try {
    if (target === "system") {
      // Nothing to draw: the Dock shows the bundle's layered icon. Only undo an earlier picture.
      if (dockHoldsPicture) {
        const status = fileIconLibrary()?.resetDockTile();
        if (status !== 0) return false;
        dockHoldsPicture = false;
      }
      return true;
    }
    const image = loadPlatedIcon(target);
    if (!image) return false;
    if (process.platform === "darwin") {
      app.dock?.setIcon(image);
      dockHoldsPicture = true;
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.setIcon(image);
    }
    return true;
  } catch (error) {
    console.warn("[z8l] app icon not applied", error);
    return false;
  }
}

const dockIcon = createIconApplier((icon) => {
  rememberBundleIcon(icon);
  return paintDockIcon(icon);
});

/**
 * Puts the saved icon on the Dock tile and asks macOS to keep it after quit.
 * Safe to call often: it only touches the Dock when the resolved icon
 * actually changes, so launch, ready and every nativeTheme "updated" don't
 * make the tile blink.
 */
export function applyDockIcon(
  style: AppIconStyle = prefsStore.load().appIcon,
  options: { force?: boolean } = {},
): boolean {
  return dockIcon.apply(resolvedAppIconStyle(style), options);
}

/**
 * Called at module load in main.ts, before `ready`, so the Dock swaps from
 * the bundle icon to the saved one as early as macOS lets an app run code.
 * Never throws. `whenReady` re-applies with `force` in case macOS ignored a
 * pre-ready call, which is invisible when the image is already the same.
 */
export function applyDockIconAtLaunch(): void {
  try {
    applyDockIcon();
  } catch (error) {
    console.warn("[z8l] early app icon skipped", error);
  }
}

export function setAppIconStyle(style: AppIconStyle): AppIconStyle {
  prefsStore.save({ appIcon: style });
  applyDockIcon(style);
  return style;
}
