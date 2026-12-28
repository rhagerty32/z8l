import type { IpcMain } from "electron";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { timedFetch } from "./fetchTimeout.js";
import { formerSharedSpacesDbPath, spaceIconsDir, spacesDbPath } from "./paths.js";
import { SpacesDb, type SpacesSnapshot } from "./spacesDb.js";
import type { syncWorker as SyncWorkerInstance } from "./syncWorker.js";
import { relayConfig, uiPreviewConfig } from "./config.js";
import { validAccessToken } from "./oauth.js";
import { tokenStore } from "./tokenStore.js";
import { SpacesCloud } from "./spacesCloud.js";
import { threadMeta } from "./spaceMeta.js";
import { localDomainIcon } from "./spaceIcon.js";
import { mailStore } from "./mailStore.js";

let cloud: SpacesCloud | null = null;

/** Supabase sync for Spaces. Off in UI preview and when the public Supabase values are missing. */
export function spacesCloud(): SpacesCloud {
  cloud ??= new SpacesCloud({
    config: uiPreviewConfig.isEnabled() ? null : relayConfig.get(),
    account: () => tokenStore.load()?.email ?? null,
    accessToken: () => validAccessToken(),
    fetch: (url, init) => timedFetch(url, init),
    nowSec: () => Math.floor(Date.now() / 1000),
  });
  return cloud;
}

let db: SpacesDb | null = null;

function spacesDb(): SpacesDb {
  db ??= new SpacesDb(spacesDbPath());
  return db;
}

const EMPTY: SpacesSnapshot = { spaces: [], events: [], calendarDismissed: false, eventsFetchedAt: null };

/**
 * True after a failed load. The renderer persists whatever it loaded, so
 * a load error that looks like "no Spaces" would wipe the table on its
 * next save. While this is set, saves are refused until a load succeeds.
 */
let spacesLoadFailed = false;

type FormerSharedSpace = { name: string; description?: string; rules?: { domains?: string[]; emails?: string[]; exclusions?: string[] } };

function formerSharedSpaces(): FormerSharedSpace[] {
  const file = formerSharedSpacesDbPath();
  if (!fs.existsSync(file)) return [];
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare("SELECT json FROM rows WHERE kind = 'space'").all() as { json: string }[];
    const out: FormerSharedSpace[] = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.json) as { name?: unknown; description?: unknown; rules?: { domains?: unknown; emails?: unknown; exclusions?: unknown } };
        if (typeof parsed.name !== "string" || !parsed.name.trim()) continue;
        const rules = parsed.rules ?? {};
        out.push({
          name: parsed.name.trim(),
          description: typeof parsed.description === "string" ? parsed.description : "",
          rules: {
            domains: Array.isArray(rules.domains) ? rules.domains.filter((x): x is string => typeof x === "string") : [],
            emails: Array.isArray(rules.emails) ? rules.emails.filter((x): x is string => typeof x === "string") : [],
            exclusions: Array.isArray(rules.exclusions) ? rules.exclusions.filter((x): x is string => typeof x === "string") : [],
          },
        });
      } catch {
        // A bad cache row is skipped.
      }
    }
    return out;
  } catch (error) {
    console.log("[z8l] former shared Spaces cache unreadable:", error instanceof Error ? error.message : String(error));
    return [];
  } finally {
    db?.close();
  }
}

/** Spaces IPC. Local metadata plus read-only Calendar on the one signed-in account. */
export function registerSpacesIpc(ipcMain: IpcMain, worker: typeof SyncWorkerInstance): void {
  ipcMain.handle("z8l:spaces-load", () => {
    try {
      const snapshot = spacesDb().load();
      spacesLoadFailed = false;
      return { ...snapshot, formerShared: formerSharedSpaces() };
    } catch (error) {
      spacesLoadFailed = true;
      console.log("[z8l] spaces load failed:", error instanceof Error ? error.message : String(error));
      return { ...EMPTY, error: "Spaces could not be loaded; saving is paused so nothing is overwritten." };
    }
  });
  ipcMain.handle("z8l:spaces-save", (_event, spaces: unknown) => {
    if (spacesLoadFailed) {
      return { ok: false as const, error: "Spaces failed to load, so this save was refused to avoid overwriting them." };
    }
    try {
      return { ok: true as const, saved: spacesDb().saveSpaces(spaces) };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  });
  ipcMain.handle("z8l:spaces-bytes", () => {
    try {
      return spacesDb().bytes();
    } catch {
      return 0;
    }
  });
  ipcMain.handle("z8l:spaces-domain-icon", (_event, domain: unknown) => {
    if (uiPreviewConfig.isEnabled() || typeof domain !== "string") return null;
    return localDomainIcon(domain, { dir: spaceIconsDir() });
  });
  ipcMain.handle("z8l:spaces-thread-meta", (_event, ids: unknown) => {
    if (uiPreviewConfig.isEnabled()) return {};
    return threadMeta(ids, (id) => mailStore.readThread(id));
  });
  ipcMain.handle("z8l:spaces-cloud-status", () => spacesCloud().status());
  ipcMain.handle("z8l:spaces-cloud-pull", () => spacesCloud().pull());
  ipcMain.handle("z8l:spaces-cloud-push", (_event, rows: unknown) => spacesCloud().push(rows));
  ipcMain.handle("z8l:spaces-cloud-settings", (_event, settings: unknown) => spacesCloud().saveSettings(settings));
  ipcMain.handle("z8l:spaces-backfill", (_event, request: unknown) => worker.backfillSpace(request));
  ipcMain.handle("z8l:calendar-status", () => worker.calendarStatus());
  ipcMain.handle("z8l:calendar-grant", () => worker.grantCalendar());
  ipcMain.handle("z8l:invite-day", (_event, request: unknown) => worker.inviteDay(request));
  ipcMain.handle("z8l:invite-rsvp", (_event, request: unknown) => worker.inviteRsvp(request));
  ipcMain.handle("z8l:calendar-dismiss", (_event, dismissed: unknown) => {
    spacesDb().setCalendarDismissed(dismissed === true);
  });
  ipcMain.handle("z8l:calendar-events", async () => {
    const result = await worker.calendarEvents();
    if ("events" in result && result.events.length) {
      try {
        spacesDb().saveEvents(result.events, Date.now());
      } catch (error) {
        console.log("[z8l] calendar save failed:", error instanceof Error ? error.message : String(error));
      }
    }
    if ("revoked" in result && result.revoked) spacesDb().clearEvents();
    return result;
  });
}
