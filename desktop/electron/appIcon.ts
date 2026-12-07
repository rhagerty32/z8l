import { app, BrowserWindow, nativeImage, systemPreferences, type NativeImage } from "electron";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import {
  createIconApplier,
  isAppIconStyle,
  resolveAppIconStyle,
  type AppIconStyle,
  type PlatedIcon,
} from "./appIconChoice.js";
import { bundledAppIcon, helperBinary } from "./config.js";
import { prefsStore } from "./mailStore.js";

export type { AppIconStyle };
export { isAppIconStyle };

const FILES: Record<PlatedIcon, string> = {
  light: "AppIconLight.png",
  dark: "AppIconDark.png",
  clear: "AppIconClear.png",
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

export function resolvedAppIconStyle(style: AppIconStyle = prefsStore.load().appIcon): PlatedIcon {
  return resolveAppIconStyle(style, deviceIsDark());
}

export function appIconPath(style: PlatedIcon): string {
  return bundledAppIcon(FILES[style]);
}

function loadPlatedIcon(icon: PlatedIcon): NativeImage | undefined {
  const file = appIconPath(icon);
  if (!file || !fs.existsSync(file)) return undefined;
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) return undefined;
  // Brand icons are already composed on the 1024 Apple icon grid.
  return image;
}

export function loadAppIcon(style: AppIconStyle): NativeImage | undefined {
  return loadPlatedIcon(resolvedAppIconStyle(style));
}

type IconLib = {
  setFileIcon: {
    async: (
      bundle: string,
      image: string,
      done: (err: Error | undefined, result: unknown) => void,
    ) => void;
  };
};

let iconLib: IconLib | null | undefined;
let persistTicket = 0;
let announced = false;

function fileIconLibrary(): IconLib | null {
  if (iconLib !== undefined) return iconLib;
  iconLib = null;
  if (process.platform !== "darwin") return iconLib;
  const file = helperBinary("libz8l_app_icon.dylib");
  if (!file || !fs.existsSync(file)) return iconLib;
  try {
    const require = createRequire(import.meta.url);
    const koffi = require("koffi") as { load: (file: string) => { func: (definition: string) => IconLib["setFileIcon"] } };
    iconLib = {
      setFileIcon: koffi.load(file).func("int z8l_set_dock_file_icon(const char *bundle, const char *image)"),
    };
  } catch (error) {
    console.warn("[z8l] app icon helper not loaded", error);
  }
  return iconLib;
}

/**
 * `dock.setIcon` disappears when the process exits, so the Dock falls back to
 * the icon baked into the app. Writing the same picture onto the bundle keeps
 * it after quit. The signature stays valid: macOS stores this beside Contents.
 */
function rememberDockIcon(icon: PlatedIcon): void {
  const api = fileIconLibrary();
  if (!api) return;
  const bundle = path.resolve(process.execPath, "..", "..");
  if (!bundle.endsWith(".app")) return;
  const image = appIconPath(icon);
  if (!image || !fs.existsSync(image)) return;
  const ticket = ++persistTicket;
  api.setFileIcon.async(bundle, image, (err, result) => {
    if (ticket !== persistTicket) return;
    if (err || result !== 0) {
      console.warn("[z8l] app icon not saved", err ?? { status: result });
      return;
    }
    if (!announced) {
      announced = true;
      console.log(`[z8l] dock icon will stay ${icon} after quit`);
    }
  });
}

function paintDockIcon(icon: PlatedIcon): boolean {
  const image = loadPlatedIcon(icon);
  if (!image) return false;
  try {
    if (process.platform === "darwin") app.dock?.setIcon(image);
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
  rememberDockIcon(icon);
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
