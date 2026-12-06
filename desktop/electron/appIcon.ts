import { app, BrowserWindow, nativeImage, systemPreferences, type NativeImage } from "electron";
import fs from "node:fs";
import path from "node:path";
import { googleConfig } from "./config.js";
import { prefsStore, type AppIconStyle } from "./mailStore.js";

export type { AppIconStyle };

type PlatedIcon = Exclude<AppIconStyle, "system">;

const FILES: Record<PlatedIcon, string> = {
  light: "AppIconLight.png",
  dark: "AppIconDark.png",
  clear: "AppIconClear.png",
};

export function isAppIconStyle(value: unknown): value is AppIconStyle {
  return value === "system" || value === "light" || value === "dark" || value === "clear";
}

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
  if (style === "system") return deviceIsDark() ? "dark" : "light";
  return style;
}

export function appIconPath(style: PlatedIcon): string {
  return path.join(googleConfig.desktopRoot, "..", "Resources", "AppIcons", FILES[style]);
}

export function loadAppIcon(style: AppIconStyle): NativeImage | undefined {
  const file = appIconPath(resolvedAppIconStyle(style));
  if (!fs.existsSync(file)) return undefined;
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) return undefined;
  // Brand icons are already composed on the 1024 Apple icon grid.
  return image;
}

export function applyDockIcon(style: AppIconStyle = prefsStore.load().appIcon): void {
  const image = loadAppIcon(style);
  if (!image) return;
  if (process.platform === "darwin") app.dock?.setIcon(image);
  for (const win of BrowserWindow.getAllWindows()) win.setIcon(image);
}

export function setAppIconStyle(style: AppIconStyle): AppIconStyle {
  prefsStore.save({ appIcon: style });
  applyDockIcon(style);
  return style;
}
