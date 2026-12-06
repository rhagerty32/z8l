import { app, type NativeImage } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileDragExtension } from "./attachmentFileDrag.js";

const byExtension = new Map<string, NativeImage>();
let generic: NativeImage | null = null;
/** One ReadIcon at a time. Overlapping calls abort the main process. */
let iconChain: Promise<void> = Promise.resolve();

async function iconForSample(samplePath: string): Promise<NativeImage | null> {
  try {
    // "large" is IconLoader::LARGE. ReadIcon on this Chromium only handles
    // small, normal, and all, and NOTREACHED()s otherwise (SIGTRAP).
    const image = await app.getFileIcon(samplePath, { size: "normal" });
    return image.isEmpty() ? null : image;
  } catch {
    return null;
  }
}

function samplePath(dir: string, ext: string): string {
  const file = path.join(dir, ext ? `sample.${ext}` : "file");
  if (!fs.existsSync(file)) fs.writeFileSync(file, "");
  return file;
}

/**
 * Do not call getFileIcon during launch, and never more than one at a time.
 * Opening threads stages every image attachment, which used to request a
 * "large" icon per new extension. That size traps in IconLoader::ReadIcon,
 * and a burst of the calls that do work aborts Electron on macOS 27.
 */
export function preloadFileDragIcons(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

export function rememberFileDragIcon(filename: string, dir: string): Promise<void> {
  const ext = fileDragExtension(filename);
  if (ext ? byExtension.has(ext) : generic) return Promise.resolve();
  const run = iconChain.then(async () => {
    if (ext ? byExtension.has(ext) : generic) return;
    fs.mkdirSync(dir, { recursive: true });
    const image = await iconForSample(samplePath(dir, ext));
    if (!image) return;
    if (ext) byExtension.set(ext, image);
    else generic = image;
  });
  iconChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** System icon for this filename, or the generic document icon once it has loaded. */
export function fileDragIconFor(filename: string): NativeImage | null {
  return byExtension.get(fileDragExtension(filename)) ?? generic;
}
