import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sanitizeContactNotes } from "../contactNotesStore.js";
import { stripUiSettingsSecrets } from "../pluginSecretsCore.js";
import { sanitizeUiSettings } from "../uiSettings.js";
import type { SnapshotFileSource } from "./chunks.js";

/**
 * Snapshot export: a consistent copy of mail.sqlite plus settings, contact
 * notes, and the content-addressed blob store, staged in a temp directory
 * for chunking. OAuth tokens, plugin secrets, and the telemetry install id
 * never enter the snapshot — they live in separate safeStorage files and
 * the crash-reports dir, none of which are read here. As a second line of
 * defense, secret-shaped meta keys are stripped from the sqlite copy.
 */

/**
 * Meta keys removed from the snapshot copy. mail.sqlite meta holds: account,
 * historyID, pageCursors, listPrefixes, conversationOrder, gmailLabels,
 * pendingThreadIDs, catchUpTokens, accountUnread, labelCounts, lastSyncedAt,
 * emailedAt, inviteScanVersion, source, confirmLegacy. Of those,
 * catchUpTokens (Gmail page tokens for catch-up listing) is useless to the
 * phone and token-shaped, so it goes; the regex catches anything
 * secret-shaped a future version might add.
 */
const STRIPPED_META_KEYS = new Set(["catchUpTokens"]);
const SECRET_META_KEY = /token|secret|password|api[-_]?key|install|telemetry|credential/i;

export function isStrippedMetaKey(key: string): boolean {
  return STRIPPED_META_KEYS.has(key) || SECRET_META_KEY.test(key);
}

export type SnapshotExport = {
  dir: string;
  files: SnapshotFileSource[];
  emailCount: number;
  historyId: string;
  cleanup(): void;
};

export type SnapshotPaths = {
  mailDbPath: string;
  blobsDir: string;
  prefsPath: string;
  contactNotesPath: string;
  /** Parent dir for the staging folder (userData). */
  stagingParent: string;
};

const BLOB_FILE = /^([a-f0-9]{64})\.(png|jpg|gif|webp|bmp)$/;

/** settings.json body: prefs/themes with secrets stripped, local paths dropped. */
export function buildSettingsJson(prefsRaw: unknown): string {
  const prefs =
    prefsRaw && typeof prefsRaw === "object" && !Array.isArray(prefsRaw)
      ? (prefsRaw as Record<string, unknown>)
      : {};
  const settings: Record<string, unknown> = {
    uiSettings: stripUiSettingsSecrets(sanitizeUiSettings(prefs.uiSettings)),
  };
  if (prefs.shortcuts && typeof prefs.shortcuts === "object") settings.shortcuts = prefs.shortcuts;
  if (typeof prefs.appIcon === "string") settings.appIcon = prefs.appIcon;
  // downloadDir / window / appIconWritten are this Mac's local state: dropped.
  return JSON.stringify(settings, null, 2);
}

export function exportSnapshot(paths: SnapshotPaths): SnapshotExport {
  const dir = fs.mkdtempSync(path.join(paths.stagingParent, "device-sync-snapshot-"));
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });
  try {
    const files: SnapshotFileSource[] = [];

    // mail.sqlite: VACUUM INTO a consistent copy, strip meta, VACUUM again
    // so stripped values do not linger in freelist pages.
    const mailCopy = path.join(dir, "mail.sqlite");
    let emailCount = 0;
    let historyId = "";
    {
      const source = new DatabaseSync(paths.mailDbPath, { readOnly: true });
      try {
        source.exec(`VACUUM INTO '${mailCopy.replace(/'/g, "''")}'`);
      } finally {
        source.close();
      }
      const copy = new DatabaseSync(mailCopy);
      try {
        copy.exec("PRAGMA journal_mode = DELETE;");
        const keys = copy.prepare("SELECT key FROM meta").all() as { key: string }[];
        const del = copy.prepare("DELETE FROM meta WHERE key = ?");
        for (const { key } of keys) {
          if (isStrippedMetaKey(key)) del.run(key);
        }
        const history = copy
          .prepare("SELECT value FROM meta WHERE key = 'historyID'")
          .get() as { value: string } | undefined;
        historyId = history?.value ?? "";
        const count = copy.prepare("SELECT COUNT(*) AS n FROM messages").get() as { n: number };
        emailCount = count.n;
        copy.exec("VACUUM;");
      } finally {
        copy.close();
      }
    }
    files.push({ name: "mail.sqlite", path: mailCopy });

    // settings.json (prefs/themes, secrets stripped).
    let prefsRaw: unknown = {};
    try {
      prefsRaw = JSON.parse(fs.readFileSync(paths.prefsPath, "utf8"));
    } catch {
      /* no prefs yet: empty settings */
    }
    const settingsPath = path.join(dir, "settings.json");
    fs.writeFileSync(settingsPath, buildSettingsJson(prefsRaw), { mode: 0o600 });
    files.push({ name: "settings.json", path: settingsPath });

    // contact-notes.json, only when the user has notes.
    try {
      const notes = sanitizeContactNotes(
        JSON.parse(fs.readFileSync(paths.contactNotesPath, "utf8")),
      );
      if (Object.keys(notes).length > 0) {
        const notesPath = path.join(dir, "contact-notes.json");
        fs.writeFileSync(notesPath, JSON.stringify(notes, null, 2), { mode: 0o600 });
        files.push({ name: "contact-notes.json", path: notesPath });
      }
    } catch {
      /* no contact notes file */
    }

    // Blobs: content-addressed inline images, named blobs/<sha256> per the
    // contract (the on-disk extension is dropped; bytes are the identity).
    try {
      for (const entry of fs.readdirSync(paths.blobsDir).sort()) {
        const match = BLOB_FILE.exec(entry);
        if (!match) continue;
        files.push({
          name: `blobs/${match[1]}`,
          path: path.join(paths.blobsDir, entry),
        });
      }
    } catch {
      /* no blob dir yet */
    }

    return { dir, files, emailCount, historyId, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}
