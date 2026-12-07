import fs from "node:fs";

/**
 * Write a file so no reader ever sees half of it. `writeFileSync` truncates first, and prefs.json is read
 * by the main process and by the sync worker. A reader that lands in that gap gets nothing, falls back to
 * the defaults (icon System, demo data) and a later save writes those defaults over the user's choices.
 */
export function writeFileAtomic(file: string, data: string, mode = 0o600): void {
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, data, { mode });
    fs.renameSync(temp, file);
  } catch (error) {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      /* nothing to clean */
    }
    throw error;
  }
}
