import type { IpcMain } from "electron";
import { timedFetch } from "./fetchTimeout.js";
import { sharedSpacesDbPath } from "./paths.js";
import { SharedSpaces } from "./sharedSpaces.js";
import { SharedSpacesDb } from "./sharedSpacesDb.js";
import type { ThreadFace } from "./sharedSpacesLogic.js";
import { spacesCloud } from "./spacesIpc.js";
import type { syncWorker as SyncWorkerInstance } from "./syncWorker.js";
import { uiPreviewConfig } from "./config.js";
import { mailStore } from "./mailStore.js";
import { broadcastToWindows } from "./ipcSend.js";

let engine: SharedSpaces | null = null;
const OFF = { ok: false as const, error: "Collaborative Spaces are off in preview", unconfigured: true };

function sharedSpaces(worker: typeof SyncWorkerInstance): SharedSpaces {
  engine ??= new SharedSpaces({
    cloud: spacesCloud(),
    db: new SharedSpacesDb(sharedSpacesDbPath()),
    readThread: (id) => mailStore.readThread(id),
    hydrate: (ids) => worker.hydrateShareBodies(ids),
    holdGmail: () => worker.holdShareGmail(),
    releaseGmail: () => worker.releaseShareGmail(),
    attachmentBytes: (messageId, attachmentId, max) => worker.sharedAttachmentBytes(messageId, attachmentId, max),
    ownAddresses: () => worker.ownAddresses(),
    upload: async (url, headers, bytes) => {
      try {
        const response = await timedFetch(url, { method: "PUT", headers, body: bytes });
        // 412: this exact object is already there (If-None-Match), which is what we wanted.
        return response.ok || response.status === 412;
      } catch {
        return false;
      }
    },
    download: async (url) => {
      try {
        const response = await timedFetch(url);
        return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
      } catch {
        return null;
      }
    },
    nowMs: () => Date.now(),
    log: (message) => console.log(`[z8l] shared spaces: ${message}`),
    onShareProgress: (spaceId, done, total) => broadcastToWindows("z8l:space-sync", { spaceId, done, total }),
  });
  return engine;
}

function faces(value: unknown): ThreadFace[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
    .map((f) => ({
      threadId: typeof f.threadId === "string" ? f.threadId : "",
      subject: typeof f.subject === "string" ? f.subject.slice(0, 300) : "",
      mailbox: typeof f.mailbox === "string" ? f.mailbox : undefined,
      reason: f.reason === "manual" ? ("manual" as const) : ("rule" as const),
    }))
    .filter((f) => f.threadId.length > 0 && f.threadId.length <= 200)
    .slice(0, 2000);
}

/** Collaborative Spaces IPC. Mail leaves this Mac only through `shared-sync`, per message, after the checks in sharedSpacesLogic.ts. */
export function registerSharedSpacesIpc(ipcMain: IpcMain, worker: typeof SyncWorkerInstance): void {
  const preview = () => uiPreviewConfig.isEnabled();
  ipcMain.handle("z8l:shared-snapshot", () => (preview() ? null : sharedSpaces(worker).snapshot()));
  ipcMain.handle("z8l:shared-pull", () => (preview() ? OFF : sharedSpaces(worker).pull()));
  ipcMain.handle("z8l:shared-rpc", (_event, name: unknown, args: unknown) => (preview() || typeof name !== "string" ? OFF : sharedSpaces(worker).rpc(name, args)));
  ipcMain.handle("z8l:shared-action", (_event, route: unknown, body: unknown) => (preview() || typeof route !== "string" ? OFF : sharedSpaces(worker).route(route, body)));
  ipcMain.handle("z8l:shared-sync", (_event, spaceId: unknown, threads: unknown) =>
    preview() || typeof spaceId !== "string" ? OFF : sharedSpaces(worker).sync(spaceId, faces(threads)),
  );
  ipcMain.handle("z8l:shared-thread", (_event, spaceId: unknown, threadId: unknown, subject: unknown) =>
    preview() || typeof spaceId !== "string" || typeof threadId !== "string" || threadId.length > 200
      ? null
      : sharedSpaces(worker).threadPlan(spaceId, threadId, typeof subject === "string" ? subject.slice(0, 1000) : ""),
  );
  ipcMain.handle("z8l:shared-body", (_event, spaceId: unknown, blobId: unknown) =>
    preview() || typeof spaceId !== "string" || typeof blobId !== "string" ? OFF : sharedSpaces(worker).readBody(spaceId, blobId),
  );
  ipcMain.handle("z8l:shared-file", async (_event, spaceId: unknown, blobId: unknown) => {
    if (preview() || typeof spaceId !== "string" || typeof blobId !== "string") return OFF;
    const r = await sharedSpaces(worker).readFile(spaceId, blobId);
    if (!r.ok || !r.bytes) return r;
    return { ok: true as const, dataURL: `data:${r.mime};base64,${Buffer.from(r.bytes).toString("base64")}`, byteCount: r.bytes.length };
  });
}
