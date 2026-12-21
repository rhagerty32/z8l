import type { IpcMain } from "electron";
import { timedFetch } from "./fetchTimeout.js";
import { spaceIconsDir, spacesDbPath } from "./paths.js";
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

/** Spaces IPC. Local metadata plus read-only Calendar on the one signed-in account. */
export function registerSpacesIpc(ipcMain: IpcMain, worker: typeof SyncWorkerInstance): void {
  ipcMain.handle("z8l:spaces-load", () => {
    try {
      return spacesDb().load();
    } catch (error) {
      console.log("[z8l] spaces load failed:", error instanceof Error ? error.message : String(error));
      return EMPTY;
    }
  });
  ipcMain.handle("z8l:spaces-save", (_event, spaces: unknown) => {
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
