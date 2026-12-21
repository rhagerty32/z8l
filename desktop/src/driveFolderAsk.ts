import { useSyncExternalStore } from "react";
import { getAppPrefs, patchAppPrefs } from "./appPrefs.ts";
import type { PersonColor } from "./types.ts";

export type DriveFolderChoice = { id: string; name: string };

export type DriveShareRole = "reader" | "commenter" | "writer";
export type DriveShare = { email: string; role: DriveShareRole };
export type DriveReader = {
  email: string;
  name: string;
  pictureURL?: string;
  initials?: string;
  color?: PersonColor;
};

export type DriveFolderAsk = {
  token: number;
  fileLabel: string;
  readers: DriveReader[];
  upload: (folder: DriveFolderChoice, shares: DriveShare[]) => Promise<boolean>;
  resolve: (ok: boolean) => void;
};

let pending: DriveFolderAsk | null = null;
let askToken = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function askDriveFolder(input: {
  fileLabel: string;
  readers: DriveReader[];
  upload: (folder: DriveFolderChoice, shares: DriveShare[]) => Promise<boolean>;
}): Promise<boolean> {
  if (pending) pending.resolve(false);
  return new Promise((resolve) => {
    pending = { ...input, token: ++askToken, resolve };
    emit();
  });
}

export function currentDriveFolderAsk(): DriveFolderAsk | null {
  return pending;
}

export function subscribeDriveFolderAsk(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDriveFolderAsk(): DriveFolderAsk | null {
  return useSyncExternalStore(subscribeDriveFolderAsk, currentDriveFolderAsk, () => null);
}

export function rememberDriveFolder(folder: DriveFolderChoice, keep: boolean): void {
  if (keep || getAppPrefs().driveFolderMode === "always") patchAppPrefs({ driveFolder: folder });
}

export function finishDriveFolderAsk(ok: boolean): void {
  const ask = pending;
  pending = null;
  emit();
  ask?.resolve(ok);
}
