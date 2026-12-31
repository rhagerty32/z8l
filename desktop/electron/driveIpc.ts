import { ipcMain } from "electron";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { googleConfig } from "./config.js";
import { bytesFromDataURL, createDriveFolder, downloadDriveFile, DriveApiError, DRIVE_FILE_SCOPE, DRIVE_SCOPE, ensureDriveShares, fetchDrivePreview, listDriveFolders, listDriveItems, listDriveShares, listSharedDrives, readDriveItem, searchDriveFolders, searchDriveItems, setDriveShareRole, shareDriveFile, syncDriveReaders, uploadDriveFile, type DrivePreview } from "./driveApi.js";
import { DROPPED_FILE_MAX_BYTES } from "./droppedFile.js";
import { mimeFromFilename } from "./clipboardFiles.js";
import { GoogleAuthError, grantScopes, hasGrantedScope, pickDriveFolder, validAccessToken } from "./oauth.js";

export type DriveIpcOk<T> = { ok: true } & T;
export type DriveIpcFail = { ok: false; error: string; reason?: "no-key" };

function fail(error: unknown, reason?: "no-key"): DriveIpcFail {
  if (error instanceof GoogleAuthError) return { ok: false, error: error.message, reason };
  if (error instanceof Error && error.message) return { ok: false, error: error.message, reason };
  return { ok: false, error: "Drive request failed.", reason };
}

async function driveToken(): Promise<string> {
  await grantScopes([DRIVE_FILE_SCOPE]);
  return validAccessToken();
}

async function driveBrowseToken(): Promise<string> {
  await grantScopes([DRIVE_FILE_SCOPE, DRIVE_SCOPE]);
  return validAccessToken();
}

/** Download & attach cap: strictly under 25 MB. */
const DRIVE_ATTACH_LIMIT = 25 * 1024 * 1024;

type NeedsScope = { ok: false; error: string; reason: "needs-scope" };

const NEEDS_SCOPE: NeedsScope = {
  ok: false,
  error: "Drive access is not granted yet.",
  reason: "needs-scope",
};

/**
 * Picker calls never pop a consent window. Browsing, downloading and
 * sharing a pre-existing file need full Drive access; without it the
 * picker shows its grant step and only the explicit grant handler asks.
 */
async function pickerToken(): Promise<string | null> {
  if (!hasGrantedScope(DRIVE_SCOPE)) return null;
  return validAccessToken();
}

/** Edit-access on a link: full Drive when granted (picked files), else the upload scope. */
async function shareToken(): Promise<string> {
  if (hasGrantedScope(DRIVE_SCOPE)) return validAccessToken();
  return driveToken();
}

function emailOf(value: unknown): string {
  if (typeof value === "string") return value.trim().toLowerCase();
  if (!value || typeof value !== "object") return "";
  const email = (value as { email?: unknown }).email;
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

function roleOf(value: unknown): "reader" | "commenter" | "writer" {
  if (!value || typeof value !== "object") return "reader";
  const role = (value as { role?: unknown }).role;
  if (role === "commenter" || role === "writer") return role;
  return "reader";
}

function readersOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    const email = emailOf(item);
    if (!email.includes("@") || email.includes(" ") || out.includes(email)) continue;
    out.push(email);
    if (out.length >= 50) break;
  }
  return out;
}

function sharesOf(value: unknown): Array<{ email: string; role: "reader" | "commenter" | "writer" }> {
  if (!Array.isArray(value)) return [];
  const out: Array<{ email: string; role: "reader" | "commenter" | "writer" }> = [];
  for (const item of value) {
    const email = emailOf(item);
    if (!email.includes("@") || email.includes(" ") || out.some((share) => share.email === email)) continue;
    out.push({ email, role: roleOf(item) });
    if (out.length >= 50) break;
  }
  return out;
}

type PreviewResult =
  | { ok: true; preview: DrivePreview }
  | { ok: false; error: string; reason?: "denied" | "no-key" };

const PREVIEW_CACHE_MS = 5 * 60 * 1000;
const previewCache = new Map<string, { at: number; value: PreviewResult }>();
const previewInflight = new Map<string, Promise<PreviewResult>>();

export function registerDriveIpc(): void {
  ipcMain.handle("z8l:drive-picker-configured", () => googleConfig.clientID() != null);

  ipcMain.handle("z8l:drive-picker-status", () => ({
    configured: googleConfig.clientID() != null,
    granted: hasGrantedScope(DRIVE_SCOPE),
  }));

  // The one picker call that may open Google consent, from the grant button.
  ipcMain.handle("z8l:drive-picker-grant", async () => {
    if (googleConfig.clientID() == null) {
      return { ok: false as const, error: "Drive is not configured in this build." };
    }
    try {
      await grantScopes([DRIVE_FILE_SCOPE, DRIVE_SCOPE]);
      return { ok: true as const, granted: hasGrantedScope(DRIVE_SCOPE) };
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-list-items", async (_event, payload: unknown) => {
    const input = payload && typeof payload === "object" ? (payload as { parentId?: unknown; driveId?: unknown }) : {};
    const parentId = typeof input.parentId === "string" ? input.parentId : "root";
    const driveId = typeof input.driveId === "string" ? input.driveId : undefined;
    try {
      const token = await pickerToken();
      if (!token) return NEEDS_SCOPE;
      const items = await listDriveItems({ token }, parentId, driveId);
      return { ok: true as const, items };
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-search-items", async (_event, payload: unknown) => {
    const input = payload && typeof payload === "object" ? (payload as { query?: unknown; space?: unknown }) : {};
    const query = typeof input.query === "string" ? input.query : "";
    const space = input.space === "shared" ? "shared" : "my";
    try {
      const token = await pickerToken();
      if (!token) return NEEDS_SCOPE;
      const items = await searchDriveItems({ token }, query, space);
      return { ok: true as const, items };
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-download-file", async (_event, payload: unknown) => {
    const input = payload && typeof payload === "object" ? (payload as { fileId?: unknown }) : {};
    const fileId = typeof input.fileId === "string" ? input.fileId.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(fileId)) return { ok: false as const, error: "Couldn't read that file." };
    try {
      const token = await pickerToken();
      if (!token) return NEEDS_SCOPE;
      const file = await downloadDriveFile({ token }, fileId, DRIVE_ATTACH_LIMIT);
      return {
        ok: true as const,
        filename: file.name,
        mimeType: file.mimeType,
        byteCount: file.byteCount,
        dataURL: `data:${file.mimeType};base64,${Buffer.from(file.body).toString("base64")}`,
      };
    } catch (error) {
      return fail(error);
    }
  });

  // Share picked links with To/Cc on send/schedule. Non-destructive:
  // existing shares on the file are kept, roles only ever raised.
  ipcMain.handle("z8l:drive-share-links", async (_event, payload: unknown) => {
    const input = payload && typeof payload === "object" ? (payload as { links?: unknown }) : {};
    const links = (Array.isArray(input.links) ? input.links : [])
      .flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const fileId = (item as { fileId?: unknown }).fileId;
        if (typeof fileId !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(fileId.trim())) return [];
        const shares = sharesOf((item as { shares?: unknown }).shares);
        return shares.length ? [{ fileId: fileId.trim(), shares }] : [];
      })
      .slice(0, 20);
    if (!links.length) return { ok: true as const, rejected: [], failed: [] };
    try {
      const token = await pickerToken();
      if (!token) return NEEDS_SCOPE;
      const rejected: Array<{ fileId: string; email: string }> = [];
      const failed: Array<{ fileId: string; error: string }> = [];
      for (const link of links) {
        try {
          const result = await ensureDriveShares({ token }, link);
          for (const email of result.rejected) rejected.push({ fileId: link.fileId, email });
        } catch (error) {
          failed.push({
            fileId: link.fileId,
            error: error instanceof Error && error.message ? error.message : "Drive request failed.",
          });
        }
      }
      return { ok: true as const, rejected, failed };
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-ensure-folder", async (_event, name: unknown, parent: unknown) => {
    const folderName = typeof name === "string" ? name : "z8l";
    const parentId = parent && typeof parent === "object" && typeof (parent as { parentId?: unknown }).parentId === "string"
      ? (parent as { parentId: string }).parentId
      : undefined;
    try {
      const token = parentId ? await driveBrowseToken() : await driveToken();
      const folder = await createDriveFolder({ token }, { name: folderName, parentId });
      return { ok: true as const, ...folder };
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-list-folders", async (_event, payload: unknown) => {
    const input = payload && typeof payload === "object" ? (payload as { parentId?: unknown; driveId?: unknown }) : {};
    const parentId = typeof input.parentId === "string" ? input.parentId : "root";
    const driveId = typeof input.driveId === "string" ? input.driveId : undefined;
    try {
      const token = await driveBrowseToken();
      const folders = await listDriveFolders({ token }, parentId, driveId);
      return { ok: true as const, folders };
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-search-folders", async (_event, payload: unknown) => {
    const input = payload && typeof payload === "object" ? (payload as { query?: unknown; space?: unknown }) : {};
    const query = typeof input.query === "string" ? input.query : "";
    const space = input.space === "shared" ? "shared" : "my";
    try {
      const token = await driveBrowseToken();
      const folders = await searchDriveFolders({ token }, query, space);
      return { ok: true as const, folders };
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-list-drives", async () => {
    try {
      const token = await driveBrowseToken();
      const drives = await listSharedDrives({ token });
      return { ok: true as const, drives };
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-pick-folder", async () => {
    try {
      const picked = await pickDriveFolder();
      if (!picked) return { ok: true as const, folder: null };
      const item = await readDriveItem({ token: picked.accessToken }, picked.id);
      if (item.mimeType !== "application/vnd.google-apps.folder") {
        return { ok: false as const, error: "Choose a folder." };
      }
      return { ok: true as const, folder: { id: item.id, name: item.name } };
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-sync-share", async (_event, payload: unknown) => {
    const input = payload && typeof payload === "object" ? (payload as { fileIds?: unknown; readers?: unknown }) : {};
    const fileIds = Array.isArray(input.fileIds) ? input.fileIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0) : [];
    if (!fileIds.length) return { ok: true as const };
    try {
      const token = await driveToken();
      const readers = readersOf(input.readers);
      for (const fileId of fileIds.slice(0, 20)) {
        await syncDriveReaders({ token }, { fileId, readers });
      }
      return { ok: true as const };
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-list-shares", async (_event, payload: unknown) => {
    const input = payload && typeof payload === "object" ? (payload as { fileId?: unknown }) : {};
    const fileId = typeof input.fileId === "string" ? input.fileId.trim() : "";
    if (!fileId) return { ok: false as const, error: "Couldn't read that file." };
    try {
      const token = await shareToken();
      const people = await listDriveShares({ token }, fileId);
      return { ok: true as const, people };
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-set-share", async (_event, payload: unknown) => {
    const input = payload && typeof payload === "object" ? (payload as { fileId?: unknown; email?: unknown; role?: unknown }) : {};
    const fileId = typeof input.fileId === "string" ? input.fileId.trim() : "";
    const email = emailOf(input.email);
    if (!fileId || !email.includes("@")) return { ok: false as const, error: "Couldn't update that person's access." };
    try {
      const token = await shareToken();
      await setDriveShareRole({ token }, { fileId, email, role: roleOf(input) });
      return { ok: true as const };
    } catch (error) {
      return fail(error);
    }
  });

  // Link previews in messages. Opening a thread must never pop a consent
  // window: without full Drive access already granted this answers
  // `needs-scope` and the card offers an explicit Enable button, which
  // re-calls with `enable: true` to run the incremental consent.
  ipcMain.handle("z8l:drive-preview", async (_event, payload: unknown) => {
    const input = payload && typeof payload === "object" ? (payload as { id?: unknown; enable?: unknown }) : {};
    const id = typeof input.id === "string" ? input.id.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) {
      return { ok: false as const, error: "That Drive link is not valid.", reason: "denied" as const };
    }
    try {
      if (!hasGrantedScope(DRIVE_SCOPE)) {
        if (input.enable !== true) {
          return { ok: false as const, error: "Drive preview is not enabled yet.", reason: "needs-scope" as const };
        }
        await grantScopes([DRIVE_FILE_SCOPE, DRIVE_SCOPE]);
      }
      const cached = previewCache.get(id);
      if (cached && Date.now() - cached.at < PREVIEW_CACHE_MS) return cached.value;
      let pending = previewInflight.get(id);
      if (!pending) {
        pending = (async (): Promise<PreviewResult> => {
          try {
            const token = await validAccessToken();
            const preview = await fetchDrivePreview({ token }, id);
            return { ok: true as const, preview };
          } catch (error) {
            if (error instanceof DriveApiError && (error.status === 403 || error.status === 404)) {
              return {
                ok: false as const,
                error: "You don't have access to this Drive item.",
                reason: "denied" as const,
              };
            }
            return fail(error);
          }
        })();
        previewInflight.set(id, pending);
        void pending.finally(() => previewInflight.delete(id));
      }
      const value = await pending;
      // Cache hits and clean denials per id; transient failures retry next open.
      if (value.ok || value.reason === "denied") {
        previewCache.set(id, { at: Date.now(), value });
      }
      return value;
    } catch (error) {
      return fail(error);
    }
  });

  ipcMain.handle("z8l:drive-upload", async (_event, payload: unknown) => {
    const input = payload && typeof payload === "object" ? (payload as { filePath?: unknown; dataURL?: unknown; filename?: unknown; parentId?: unknown; readers?: unknown; uploadId?: unknown }) : {};
    const filePath = typeof input.filePath === "string" ? input.filePath : "";
    const dataURL = typeof input.dataURL === "string" ? input.dataURL : "";
    const parentId = typeof input.parentId === "string" ? input.parentId.trim() : "";
    if ((!filePath && !dataURL) || filePath.includes("\0") || !parentId) return { ok: false as const, error: "Couldn't upload that file." };
    try {
      let body: Uint8Array;
      let name: string;
      if (dataURL) {
        const decoded = bytesFromDataURL(dataURL);
        if (!decoded || decoded.byteLength === 0) return { ok: false as const, error: "Couldn't read that file." };
        if (decoded.byteLength > DROPPED_FILE_MAX_BYTES) return { ok: false as const, error: "That file is too large to upload." };
        body = decoded;
        const given = typeof input.filename === "string" ? input.filename.trim() : "";
        name = given || "File";
      } else {
        const resolved = path.resolve(filePath);
        const info = await stat(resolved);
        if (info.isDirectory()) return { ok: false as const, error: "Folders can't be attached." };
        if (!info.isFile()) return { ok: false as const, error: "Couldn't read that file." };
        if (info.size > DROPPED_FILE_MAX_BYTES) return { ok: false as const, error: "That file is too large to upload." };
        body = new Uint8Array(await readFile(resolved));
        name = path.basename(resolved) || "File";
      }
      // A folder the user already has is outside drive.file. The same Drive scope that lists it can write into it.
      const token = await driveBrowseToken();
      const sender = _event.sender;
      const uploaded = await uploadDriveFile(
        { token },
        {
          name,
          mimeType: mimeFromFilename(name),
          body,
          parentId,
          onProgress: (loaded, total) => {
            if (sender.isDestroyed()) return;
            sender.send("z8l:drive-upload-progress", {
              uploadId: typeof input.uploadId === "string" ? input.uploadId : "",
              loaded,
              total,
            });
          },
        },
      );
      const share = await shareDriveFile({ token }, { fileId: uploaded.id, shares: sharesOf(input.readers) });
      return { ok: true as const, url: uploaded.url, name: uploaded.name, shared: share.shared, rejected: share.rejected };
    } catch (error) {
      return fail(error);
    }
  });
}
