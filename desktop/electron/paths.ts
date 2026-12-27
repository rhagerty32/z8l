import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { desktopDataFolder, isDevBuild } from "./devBuild.js";

let resolved: string | null = null;

export function userDataDir(): string {
  if (resolved) return resolved;
  const dev = isDevBuild({ isPackaged: app.isPackaged, defaultApp: process.defaultApp });
  const dir = path.join(app.getPath("appData"), desktopDataFolder(dev));
  fs.mkdirSync(dir, { recursive: true });
  resolved = dir;
  return dir;
}

export function prefsPath(): string {
  return path.join(userDataDir(), "prefs.json");
}

export function contactOverridesPath(): string {
  return path.join(userDataDir(), "contact-overrides.json");
}

export function contactNotesPath(): string {
  return path.join(userDataDir(), "contact-notes.json");
}

export function quotaBackoffPath(): string {
  return path.join(userDataDir(), "quota-backoff.json");
}

export function gmailPushPath(): string {
  return path.join(userDataDir(), "gmail-push.json");
}

export function mailPath(): string {
  return path.join(userDataDir(), "mail.json");
}

export function mailDbPath(): string {
  return path.join(userDataDir(), "mail.sqlite");
}

export function tokensPath(): string {
  return path.join(userDataDir(), "google-tokens.bin");
}

export function hubspotTokenPath(): string {
  return path.join(userDataDir(), "hubspot-token.bin");
}

export function slackTokenPath(): string {
  return path.join(userDataDir(), "slack-token.bin");
}

export function linearTokenPath(): string {
  return path.join(userDataDir(), "linear-token.bin");
}

export function ticktickTokenPath(): string {
  return path.join(userDataDir(), "ticktick-token.bin");
}

export function gohighlevelTokenPath(): string {
  return path.join(userDataDir(), "gohighlevel-token.bin");
}

export function grokKeyPath(): string {
  return path.join(userDataDir(), "grok-key.bin");
}

export function museKeyPath(): string {
  return path.join(userDataDir(), "muse-key.bin");
}

export function avatarsDir(): string {
  const dir = path.join(userDataDir(), "avatars");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function blobsDir(): string {
  return path.join(userDataDir(), "blobs");
}

/** Space rules, notes and matched Calendar events. Separate from mail.sqlite. */
export function spacesDbPath(): string {
  return path.join(userDataDir(), "spaces.sqlite");
}

/** Old Collaborative Spaces cache. Read once so a shared Space can come back as a solo Space. */
export function formerSharedSpacesDbPath(): string {
  return path.join(userDataDir(), "shared-spaces.sqlite");
}

/** Device-sync identity + paired peers, safeStorage-encrypted like the token store. */
export function deviceSyncIdentityPath(): string {
  return path.join(userDataDir(), "device-sync-identity.bin");
}

/** Settings sync cursor, dirty keys, and the device id used for last-write-wins. */
export function settingsSyncStatePath(): string {
  return path.join(userDataDir(), "settings-sync-state.json");
}

/** Plugin-sync master key. Encrypted with safeStorage. Never uploaded. */
export function syncMasterKeyPath(): string {
  return path.join(userDataDir(), "sync-master-key.bin");
}

/** Domain icons saved once, so a Space thumbnail does not fetch the site again. */
export function spaceIconsDir(): string {
  const dir = path.join(userDataDir(), "space-icons");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
