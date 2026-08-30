import { app, nativeImage, type NativeImage } from "electron";
import fs from "node:fs";
import path from "node:path";
import { googleConfig } from "./config.js";
import { prefsStore, type AppIconStyle } from "./mailStore.js";

export type { AppIconStyle };

const FILES: Record<AppIconStyle, string> = {
  light: "AppIconLight.png",
  dark: "AppIconDark.png",
  clear: "AppIconClear.png",
};

export function isAppIconStyle(value: unknown): value is AppIconStyle {
  return value === "light" || value === "dark" || value === "clear";
}

export function appIconPath(style: AppIconStyle): string {
  return path.join(googleConfig.desktopRoot, "..", "Resources", "AppIcons", FILES[style]);
}

function padToMacIconGrid(image: NativeImage): NativeImage {
  const canvas = 1024;
  const art = Math.round((canvas * 13) / 16);
  const origin = Math.floor((canvas - art) / 2);
  const resized = image.resize({ width: art, height: art, quality: "best" });
  const src = resized.toBitmap();
  const out = Buffer.alloc(canvas * canvas * 4);
  const srcStride = art * 4;
  const dstStride = canvas * 4;
  for (let y = 0; y < art; y += 1) {
    src.copy(out, (y + origin) * dstStride + origin * 4, y * srcStride, (y + 1) * srcStride);
  }
  return nativeImage.createFromBitmap(out, { width: canvas, height: canvas });
}

export function loadAppIcon(style: AppIconStyle): NativeImage | undefined {
  const file = appIconPath(style);
  if (!fs.existsSync(file)) return undefined;
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) return undefined;
  return process.platform === "darwin" ? padToMacIconGrid(image) : image;
}

export function applyDockIcon(style: AppIconStyle = prefsStore.load().appIcon): void {
  const image = loadAppIcon(style);
  if (!image) return;
  if (process.platform === "darwin") app.dock?.setIcon(image);
}

export function setAppIconStyle(style: AppIconStyle): AppIconStyle {
  prefsStore.save({ appIcon: style });
  applyDockIcon(style);
  return style;
}
