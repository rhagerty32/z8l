import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

let resolved: string | null = null;

export function userDataDir(): string {
  if (resolved) return resolved;
  const dir = path.join(app.getPath("appData"), "z8l-desktop");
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

/** Collaborative Spaces cache (what teammates shared, my share state). Separate from mail.sqlite and spaces.sqlite. */
export function sharedSpacesDbPath(): string {
  return path.join(userDataDir(), "shared-spaces.sqlite");
}

/** Domain icons saved once, so a Space thumbnail does not fetch the site again. */
export function spaceIconsDir(): string {
  const dir = path.join(userDataDir(), "space-icons");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
