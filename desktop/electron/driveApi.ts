import { timedFetch } from "./fetchTimeout.js";
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
/** List folders and save a new file into one the user already has. Gmail sign-in does not ask for this. */
export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";

const FOLDER_MIME = "application/vnd.google-apps.folder";

export type DriveResponse = {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
  arrayBuffer?: () => Promise<ArrayBuffer>;
};

export type DriveFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array }) => Promise<DriveResponse>;

type DriveClient = { token: string; fetch?: DriveFetch };

function clientFetch(client: DriveClient): DriveFetch {
  return client.fetch ?? ((url, init) => timedFetch(url, init));
}

async function putDriveBody(
  call: DriveFetch,
  token: string,
  location: string,
  mime: string,
  body: Uint8Array,
  onProgress?: (loaded: number, total: number) => void,
): Promise<DriveResponse> {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": mime };
  if (!onProgress) {
    return call(location, { method: "PUT", headers, body });
  }
  const total = body.byteLength;
  if (total === 0) {
    onProgress(0, 0);
    return call(location, { method: "PUT", headers, body });
  }
  let offset = 0;
  let last: DriveResponse | null = null;
  while (offset < total) {
    const end = Math.min(offset + UPLOAD_CHUNK, total);
    last = await call(location, {
      method: "PUT",
      headers: { ...headers, "Content-Range": `bytes ${offset}-${end - 1}/${total}` },
      body: body.subarray(offset, end),
    });
    if (last.status !== 308 && !last.ok) return last;
    offset = end;
    onProgress(offset, total);
    if (last.ok) return last;
  }
  if (!last) throw new Error("Drive did not start the upload.");
  return last;
}

async function readError(response: DriveResponse): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, 300) || `Drive returned ${response.status}`;
  } catch {
    return `Drive returned ${response.status}`;
  }
}

export async function createDriveFolder(
  client: DriveClient,
  args: { name: string; parentId?: string },
): Promise<{ id: string; name: string }> {
  const name = args.name.trim();
  if (!name) throw new Error("Folder name is empty.");
  const body: { name: string; mimeType: string; parents?: string[] } = { name, mimeType: FOLDER_MIME };
  if (args.parentId) body.parents = [args.parentId];
  const response = await clientFetch(client)("https://www.googleapis.com/drive/v3/files?supportsAllDrives=true", {
    method: "POST",
    headers: { Authorization: `Bearer ${client.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(await readError(response));
  const json = (await response.json()) as { id?: unknown; name?: unknown };
  if (typeof json.id !== "string" || !json.id) throw new Error("Drive did not return a folder id.");
  return { id: json.id, name: typeof json.name === "string" && json.name ? json.name : name };
}

const UPLOAD_CHUNK = 256 * 1024;

/** Bytes from a `data:` URL. Null when the value is not a data URL. */
export function bytesFromDataURL(value: string): Uint8Array | null {
  const comma = value.indexOf(",");
  if (!value.startsWith("data:") || comma < 0) return null;
  const meta = value.slice(5, comma);
  const payload = value.slice(comma + 1);
  if (meta.includes(";base64")) return new Uint8Array(Buffer.from(payload, "base64"));
  try {
    return new Uint8Array(Buffer.from(decodeURIComponent(payload)));
  } catch {
    return null;
  }
}

export async function uploadDriveFile(
  client: DriveClient,
  args: {
    name: string;
    mimeType: string;
    body: Uint8Array;
    parentId: string;
    onProgress?: (loaded: number, total: number) => void;
  },
): Promise<{ id: string; name: string; url: string }> {
  const call = clientFetch(client);
  const mime = args.mimeType || "application/octet-stream";
  const started = await call("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${client.token}`,
      "Content-Type": "application/json",
      "X-Upload-Content-Type": mime,
    },
    body: JSON.stringify({ name: args.name, parents: [args.parentId] }),
  });
  const location = started.headers.get("Location") ?? started.headers.get("location");
  if (!started.ok || !location) throw new Error(started.ok ? "Drive did not start the upload." : await readError(started));
  const uploaded = await putDriveBody(call, client.token, location, mime, args.body, args.onProgress);
  if (!uploaded.ok) throw new Error(await readError(uploaded));
  const json = (await uploaded.json()) as { id?: unknown; name?: unknown };
  if (typeof json.id !== "string" || !json.id) throw new Error("Drive did not return a file id.");
  const name = typeof json.name === "string" && json.name ? json.name : args.name;
  return { id: json.id, name, url: `https://drive.google.com/file/d/${json.id}/view` };
}

const FOLDER_ID = /^(?:root|[A-Za-z0-9_-]{1,80})$/;

export function driveFolderParentId(value: string): string {
  const parent = value.trim() || "root";
  if (!FOLDER_ID.test(parent)) throw new Error("That folder is not valid.");
  return parent;
}

export function driveFolderListQuery(parentId: string): string {
  const parent = driveFolderParentId(parentId);
  return `mimeType='${FOLDER_MIME}' and '${parent}' in parents and trashed=false`;
}

export function driveFolderSearchQuery(text: string): string {
  const safe = text.trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  if (!safe) throw new Error("Type a folder name.");
  if (safe.length > 80) throw new Error("That search is too long.");
  return `mimeType='${FOLDER_MIME}' and name contains '${safe}' and trashed=false`;
}

function namedItems(files: unknown): Array<{ id: string; name: string }> {
  const folders: Array<{ id: string; name: string }> = [];
  if (!Array.isArray(files)) return folders;
  for (const item of files) {
    if (!item || typeof item !== "object") continue;
    const id = (item as { id?: unknown }).id;
    const name = (item as { name?: unknown }).name;
    if (typeof id !== "string" || !FOLDER_ID.test(id)) continue;
    if (typeof name !== "string" || !name.trim()) continue;
    folders.push({ id, name: name.trim() });
  }
  return folders;
}

export async function listDriveFolders(
  client: DriveClient,
  parentId: string,
  driveId?: string,
): Promise<Array<{ id: string; name: string }>> {
  const query = driveFolderListQuery(parentId);
  const shared = driveId ? driveFolderParentId(driveId) : "";
  const call = clientFetch(client);
  const folders: Array<{ id: string; name: string }> = [];
  let pageToken = "";
  for (let page = 0; page < 5; page += 1) {
    const url = new URL("https://www.googleapis.com/drive/v3/files");
    url.searchParams.set("q", query);
    url.searchParams.set("fields", "nextPageToken,files(id,name)");
    url.searchParams.set("orderBy", "name");
    url.searchParams.set("pageSize", "100");
    url.searchParams.set("spaces", "drive");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    if (shared) {
      url.searchParams.set("corpora", "drive");
      url.searchParams.set("driveId", shared);
    }
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await call(url.toString(), { headers: { Authorization: `Bearer ${client.token}` } });
    if (!response.ok) throw new Error(await readError(response));
    const json = (await response.json()) as { nextPageToken?: unknown; files?: unknown };
    folders.push(...namedItems(json.files));
    pageToken = typeof json.nextPageToken === "string" ? json.nextPageToken : "";
    if (!pageToken) break;
  }
  return folders;
}

export type DriveFolderHit = { id: string; name: string; driveId?: string };

/** Folders whose name matches, across My Drive or every shared drive. */
export async function searchDriveFolders(
  client: DriveClient,
  text: string,
  space: "my" | "shared",
): Promise<DriveFolderHit[]> {
  const query = driveFolderSearchQuery(text);
  const call = clientFetch(client);
  const hits: DriveFolderHit[] = [];
  let pageToken = "";
  for (let page = 0; page < 3 && hits.length < 40; page += 1) {
    const url = new URL("https://www.googleapis.com/drive/v3/files");
    url.searchParams.set("q", query);
    url.searchParams.set("fields", "nextPageToken,files(id,name,driveId)");
    url.searchParams.set("orderBy", "name");
    url.searchParams.set("pageSize", "50");
    url.searchParams.set("spaces", "drive");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    url.searchParams.set("corpora", space === "shared" ? "allDrives" : "user");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await call(url.toString(), { headers: { Authorization: `Bearer ${client.token}` } });
    if (!response.ok) throw new Error(await readError(response));
    const json = (await response.json()) as { nextPageToken?: unknown; files?: unknown };
    const files = Array.isArray(json.files) ? json.files : [];
    for (const item of files) {
      if (!item || typeof item !== "object") continue;
      const id = (item as { id?: unknown }).id;
      const name = (item as { name?: unknown }).name;
      const driveId = (item as { driveId?: unknown }).driveId;
      if (typeof id !== "string" || !FOLDER_ID.test(id)) continue;
      if (typeof name !== "string" || !name.trim()) continue;
      const shared = typeof driveId === "string" && FOLDER_ID.test(driveId) ? driveId : undefined;
      if (space === "shared" && !shared) continue;
      if (space === "my" && shared) continue;
      hits.push({ id, name: name.trim(), driveId: shared });
      if (hits.length >= 40) break;
    }
    pageToken = typeof json.nextPageToken === "string" ? json.nextPageToken : "";
    if (!pageToken) break;
  }
  return hits;
}

/** Shared drives (Team Drives) on this account. */
export async function listSharedDrives(client: DriveClient): Promise<Array<{ id: string; name: string }>> {
  const call = clientFetch(client);
  const drives: Array<{ id: string; name: string }> = [];
  let pageToken = "";
  for (let page = 0; page < 5; page += 1) {
    const url = new URL("https://www.googleapis.com/drive/v3/drives");
    url.searchParams.set("pageSize", "100");
    url.searchParams.set("fields", "nextPageToken,drives(id,name)");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await call(url.toString(), { headers: { Authorization: `Bearer ${client.token}` } });
    if (!response.ok) throw new Error(await readError(response));
    const json = (await response.json()) as { nextPageToken?: unknown; drives?: unknown };
    drives.push(...namedItems(json.drives));
    pageToken = typeof json.nextPageToken === "string" ? json.nextPageToken : "";
    if (!pageToken) break;
  }
  return drives;
}

export async function readDriveItem(
  client: DriveClient,
  fileId: string,
): Promise<{ id: string; name: string; mimeType: string }> {
  const response = await clientFetch(client)(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType`,
    { headers: { Authorization: `Bearer ${client.token}` } },
  );
  if (!response.ok) throw new Error(await readError(response));
  const json = (await response.json()) as { id?: unknown; name?: unknown; mimeType?: unknown };
  if (typeof json.id !== "string" || !json.id) throw new Error("Drive did not return that folder.");
  return {
    id: json.id,
    name: typeof json.name === "string" && json.name ? json.name : "Folder",
    mimeType: typeof json.mimeType === "string" ? json.mimeType : "",
  };
}

export async function syncDriveReaders(
  client: DriveClient,
  args: { fileId: string; readers: string[] },
): Promise<void> {
  const call = clientFetch(client);
  const fileId = encodeURIComponent(args.fileId);
  const listed = await call(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions?supportsAllDrives=true&fields=permissions(id,type,role,emailAddress)`, {
    headers: { Authorization: `Bearer ${client.token}` },
  });
  if (!listed.ok) throw new Error(await readError(listed));
  const json = (await listed.json()) as { permissions?: Array<{ id?: unknown; type?: unknown; role?: unknown; emailAddress?: unknown }> };
  const people = (json.permissions ?? []).flatMap((item) => {
    const id = typeof item.id === "string" ? item.id : "";
    const email = typeof item.emailAddress === "string" ? item.emailAddress.trim().toLowerCase() : "";
    if (!id || item.type !== "user" || item.role === "owner" || !email.includes("@")) return [];
    return [{ id, email }];
  });
  const wanted = new Set(args.readers.map((email) => email.trim().toLowerCase()).filter((email) => email.includes("@")));
  for (const person of people) {
    if (wanted.has(person.email)) continue;
    const removed = await call(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions/${encodeURIComponent(person.id)}?supportsAllDrives=true`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${client.token}` },
    });
    if (!removed.ok && removed.status !== 404) throw new Error(await readError(removed));
  }
  const already = new Set(people.map((person) => person.email).filter((email) => wanted.has(email)));
  await shareDriveFile(client, {
    fileId: args.fileId,
    shares: [...wanted].filter((email) => !already.has(email)).map((email) => ({ email, role: "reader" as const })),
  });
}

export type DriveShareRole = "reader" | "commenter" | "writer";

export async function shareDriveFile(
  client: DriveClient,
  args: { fileId: string; shares: Array<{ email: string; role: DriveShareRole }> },
): Promise<{ shared: string[]; rejected: string[] }> {
  const shared: string[] = [];
  const rejected: string[] = [];
  const call = clientFetch(client);
  for (const share of args.shares) {
    const role = share.role === "writer" || share.role === "commenter" ? share.role : "reader";
    const response = await call(
      // Query flags, not body fields. Without supportsAllDrives, Drive still emails people on a shared drive.
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}/permissions?sendNotificationEmail=false&supportsAllDrives=true`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${client.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ role, type: "user", emailAddress: share.email }),
      },
    );
    if (response.ok) {
      shared.push(share.email);
      continue;
    }
    if (response.status === 400 || response.status === 403 || response.status === 404) {
      rejected.push(share.email);
      continue;
    }
    throw new Error(await readError(response));
  }
  return { shared, rejected };
}

type ListedShare = { id: string; email: string; role: DriveShareRole; owner?: boolean };

function shareRole(value: unknown): DriveShareRole {
  if (value === "writer" || value === "commenter") return value;
  return "reader";
}

async function listUserShares(client: DriveClient, fileId: string): Promise<ListedShare[]> {
  const response = await clientFetch(client)(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?supportsAllDrives=true&fields=permissions(id,type,role,emailAddress)`,
    { headers: { Authorization: `Bearer ${client.token}` } },
  );
  if (!response.ok) throw new Error(await readError(response));
  const json = (await response.json()) as { permissions?: Array<{ id?: unknown; type?: unknown; role?: unknown; emailAddress?: unknown }> };
  return (json.permissions ?? []).flatMap((item) => {
    const id = typeof item.id === "string" ? item.id : "";
    const email = typeof item.emailAddress === "string" ? item.emailAddress.trim().toLowerCase() : "";
    if (!id || item.type !== "user" || !email.includes("@")) return [];
    return [{ id, email, role: shareRole(item.role), owner: item.role === "owner" }];
  });
}

export async function listDriveShares(client: DriveClient, fileId: string): Promise<Array<{ email: string; role: DriveShareRole }>> {
  const people = await listUserShares(client, fileId);
  return people
    .filter((person) => !person.owner)
    .map((person) => ({ email: person.email, role: person.role }));
}

const ROLE_RANK: Record<DriveShareRole, number> = { reader: 0, commenter: 1, writer: 2 };

/**
 * Share a pre-existing file with these people at at least these roles.
 * Unlike syncDriveReaders (uploaded files, where leaving To/Cc unshares),
 * this never removes or downgrades anyone: a picked file keeps every
 * share it already had.
 */
export async function ensureDriveShares(
  client: DriveClient,
  args: { fileId: string; shares: Array<{ email: string; role: DriveShareRole }> },
): Promise<{ shared: string[]; rejected: string[] }> {
  const shared: string[] = [];
  const rejected: string[] = [];
  const people = await listUserShares(client, args.fileId);
  for (const share of args.shares) {
    const email = share.email.trim().toLowerCase();
    if (!email.includes("@")) continue;
    const role = shareRole(share.role);
    const current = people.find((person) => person.email === email);
    if (current?.owner || (current && ROLE_RANK[current.role] >= ROLE_RANK[role])) {
      shared.push(email);
      continue;
    }
    if (current) {
      const response = await clientFetch(client)(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}/permissions/${encodeURIComponent(current.id)}?sendNotificationEmail=false&supportsAllDrives=true`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${client.token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        },
      );
      if (response.ok) shared.push(email);
      else if (response.status === 400 || response.status === 403 || response.status === 404) rejected.push(email);
      else throw new Error(await readError(response));
      continue;
    }
    const created = await shareDriveFile(client, { fileId: args.fileId, shares: [{ email, role }] });
    shared.push(...created.shared);
    rejected.push(...created.rejected);
  }
  return { shared, rejected };
}

export async function setDriveShareRole(
  client: DriveClient,
  args: { fileId: string; email: string; role: DriveShareRole },
): Promise<void> {
  const email = args.email.trim().toLowerCase();
  const role = shareRole(args.role);
  const people = await listUserShares(client, args.fileId);
  const current = people.find((person) => person.email === email);
  if (current?.role === role) return;
  if (current) {
    const response = await clientFetch(client)(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}/permissions/${encodeURIComponent(current.id)}?sendNotificationEmail=false&supportsAllDrives=true`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${client.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      },
    );
    if (!response.ok) throw new Error(await readError(response));
    return;
  }
  const created = await shareDriveFile(client, { fileId: args.fileId, shares: [{ email, role }] });
  if (created.rejected.includes(email)) throw new Error(`Drive did not share with ${email}.`);
}

export type DrivePreviewItem = {
  id: string;
  name: string;
  mimeType: string;
  isFolder: boolean;
  size: number | null;
  modifiedTime: string | null;
  thumbnailLink: string | null;
  iconLink: string | null;
  webViewLink: string;
};

export type DrivePreview = {
  item: DrivePreviewItem;
  /** Folder children (empty for files). Capped; `hasMore` when Drive had another page. */
  children: DrivePreviewItem[];
  hasMore: boolean;
  /** Folder metadata loaded but its children could not be listed. */
  childrenUnavailable: boolean;
};

/** Drive HTTP failure with its status, so callers can tell 403/404 (no access) apart. */
export class DriveApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "DriveApiError";
    this.status = status;
  }
}

const PREVIEW_FIELDS = "id,name,mimeType,size,modifiedTime,thumbnailLink,iconLink,webViewLink";

function httpsOrNull(value: unknown): string | null {
  return typeof value === "string" && value.startsWith("https://") ? value : null;
}

/** One Drive `files` resource as a preview item. Null when it has no usable id/name. */
export function mapDrivePreviewItem(raw: unknown): DrivePreviewItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const id = typeof item.id === "string" ? item.id : "";
  const name = typeof item.name === "string" ? item.name.trim() : "";
  if (!FOLDER_ID.test(id) || !name) return null;
  const mimeType = typeof item.mimeType === "string" ? item.mimeType : "";
  const isFolder = mimeType === FOLDER_MIME;
  const size = typeof item.size === "string" ? Number(item.size) : typeof item.size === "number" ? item.size : NaN;
  return {
    id,
    name,
    mimeType,
    isFolder,
    size: Number.isFinite(size) && size >= 0 ? size : null,
    modifiedTime: typeof item.modifiedTime === "string" && item.modifiedTime ? item.modifiedTime : null,
    thumbnailLink: httpsOrNull(item.thumbnailLink),
    iconLink: httpsOrNull(item.iconLink),
    webViewLink:
      httpsOrNull(item.webViewLink) ??
      (isFolder
        ? `https://drive.google.com/drive/folders/${id}`
        : `https://drive.google.com/file/d/${id}/view`),
  };
}

/**
 * Metadata for one Drive file/folder, plus a folder's children.
 * Throws DriveApiError; 403/404 means the signed-in account cannot see it.
 */
export async function fetchDrivePreview(client: DriveClient, fileId: string): Promise<DrivePreview> {
  const id = driveFolderParentId(fileId);
  const call = clientFetch(client);
  const headers = { Authorization: `Bearer ${client.token}` };
  const response = await call(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=${PREVIEW_FIELDS}`,
    { headers },
  );
  if (!response.ok) throw new DriveApiError(response.status, await readError(response));
  const item = mapDrivePreviewItem(await response.json());
  if (!item) throw new DriveApiError(404, "Drive did not return that item.");
  if (!item.isFolder) return { item, children: [], hasMore: false, childrenUnavailable: false };

  const url = new URL("https://www.googleapis.com/drive/v3/files");
  url.searchParams.set("q", `'${id}' in parents and trashed=false`);
  url.searchParams.set("fields", `nextPageToken,files(${PREVIEW_FIELDS})`);
  url.searchParams.set("orderBy", "folder,name");
  url.searchParams.set("pageSize", "50");
  url.searchParams.set("spaces", "drive");
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  const listed = await call(url.toString(), { headers });
  if (!listed.ok) {
    return { item, children: [], hasMore: false, childrenUnavailable: true };
  }
  const json = (await listed.json()) as { nextPageToken?: unknown; files?: unknown };
  const children = (Array.isArray(json.files) ? json.files : [])
    .map(mapDrivePreviewItem)
    .filter((child): child is DrivePreviewItem => child != null);
  return {
    item,
    children,
    hasMore: typeof json.nextPageToken === "string" && json.nextPageToken.length > 0,
    childrenUnavailable: false,
  };
}


export type DrivePickerItem = DrivePreviewItem & {
  driveId?: string;
  canDownload: boolean;
  canShare: boolean;
};

const PICKER_FIELDS =
  "id,name,mimeType,size,modifiedTime,thumbnailLink,iconLink,webViewLink,driveId,capabilities(canDownload,canShare)";

/** One Drive `files` resource as a picker row. Null when it has no usable id/name. */
export function mapDrivePickerItem(raw: unknown): DrivePickerItem | null {
  const base = mapDrivePreviewItem(raw);
  if (!base || !raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const capabilities =
    item.capabilities && typeof item.capabilities === "object"
      ? (item.capabilities as Record<string, unknown>)
      : {};
  const driveId = typeof item.driveId === "string" && FOLDER_ID.test(item.driveId) ? item.driveId : undefined;
  return {
    ...base,
    driveId,
    // Absent capability means Drive did not restrict it in this listing.
    canDownload: capabilities.canDownload !== false,
    canShare: capabilities.canShare !== false,
  };
}

export function driveItemListQuery(parentId: string): string {
  const parent = driveFolderParentId(parentId);
  return `'${parent}' in parents and trashed=false`;
}

export function driveItemSearchQuery(text: string): string {
  const safe = text.trim().replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  if (!safe) throw new Error("Type a file name.");
  if (safe.length > 80) throw new Error("That search is too long.");
  return `name contains '${safe}' and trashed=false`;
}

async function listDriveItemsPage(
  client: DriveClient,
  query: string,
  options: { corpora?: string; driveId?: string; pageSize: number; maxPages: number; maxItems: number },
): Promise<DrivePickerItem[]> {
  const call = clientFetch(client);
  const items: DrivePickerItem[] = [];
  let pageToken = "";
  for (let page = 0; page < options.maxPages && items.length < options.maxItems; page += 1) {
    const url = new URL("https://www.googleapis.com/drive/v3/files");
    url.searchParams.set("q", query);
    url.searchParams.set("fields", `nextPageToken,files(${PICKER_FIELDS})`);
    url.searchParams.set("orderBy", "folder,name");
    url.searchParams.set("pageSize", String(options.pageSize));
    url.searchParams.set("spaces", "drive");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    if (options.corpora) url.searchParams.set("corpora", options.corpora);
    if (options.driveId) url.searchParams.set("driveId", options.driveId);
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await call(url.toString(), { headers: { Authorization: `Bearer ${client.token}` } });
    if (!response.ok) throw new Error(await readError(response));
    const json = (await response.json()) as { nextPageToken?: unknown; files?: unknown };
    for (const raw of Array.isArray(json.files) ? json.files : []) {
      const item = mapDrivePickerItem(raw);
      if (item) items.push(item);
      if (items.length >= options.maxItems) break;
    }
    pageToken = typeof json.nextPageToken === "string" ? json.nextPageToken : "";
    if (!pageToken) break;
  }
  return items;
}

/** Files and folders in one folder, for the composer Drive picker. */
export async function listDriveItems(
  client: DriveClient,
  parentId: string,
  driveId?: string,
): Promise<DrivePickerItem[]> {
  const shared = driveId ? driveFolderParentId(driveId) : "";
  return listDriveItemsPage(client, driveItemListQuery(parentId), {
    corpora: shared ? "drive" : undefined,
    driveId: shared || undefined,
    pageSize: 100,
    maxPages: 5,
    maxItems: 500,
  });
}

/** Files and folders whose name matches, across My Drive or every shared drive. */
export async function searchDriveItems(
  client: DriveClient,
  text: string,
  space: "my" | "shared",
): Promise<DrivePickerItem[]> {
  const hits = await listDriveItemsPage(client, driveItemSearchQuery(text), {
    corpora: space === "shared" ? "allDrives" : "user",
    pageSize: 50,
    maxPages: 3,
    maxItems: 100,
  });
  return hits.filter((item) => (space === "shared" ? Boolean(item.driveId) : !item.driveId));
}

/** Google-native types that export to an attachable file, and what they become. */
export const DRIVE_EXPORTS: Record<string, { mimeType: string; extension: string }> = {
  "application/vnd.google-apps.document": {
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extension: "docx",
  },
  "application/vnd.google-apps.spreadsheet": {
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extension: "xlsx",
  },
  "application/vnd.google-apps.presentation": {
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    extension: "pptx",
  },
  "application/vnd.google-apps.drawing": { mimeType: "image/png", extension: "png" },
  "application/vnd.google-apps.script": {
    mimeType: "application/vnd.google-apps.script+json",
    extension: "json",
  },
};

export function driveExportFor(mimeType: string): { mimeType: string; extension: string } | null {
  return DRIVE_EXPORTS[mimeType] ?? null;
}

type DriveFileMeta = {
  id: string;
  name: string;
  mimeType: string;
  size: number | null;
  canDownload: boolean;
  shortcutTargetId: string | null;
};

async function readDriveFileMeta(client: DriveClient, fileId: string): Promise<DriveFileMeta> {
  const id = driveFolderParentId(fileId);
  const response = await clientFetch(client)(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=id,name,mimeType,size,capabilities(canDownload),shortcutDetails(targetId)`,
    { headers: { Authorization: `Bearer ${client.token}` } },
  );
  if (!response.ok) throw new DriveApiError(response.status, await readError(response));
  const json = (await response.json()) as Record<string, unknown>;
  const capabilities =
    json.capabilities && typeof json.capabilities === "object"
      ? (json.capabilities as Record<string, unknown>)
      : {};
  const shortcut =
    json.shortcutDetails && typeof json.shortcutDetails === "object"
      ? (json.shortcutDetails as Record<string, unknown>)
      : {};
  const size = typeof json.size === "string" ? Number(json.size) : typeof json.size === "number" ? json.size : NaN;
  return {
    id: typeof json.id === "string" && json.id ? json.id : id,
    name: typeof json.name === "string" && json.name.trim() ? json.name.trim() : "File",
    mimeType: typeof json.mimeType === "string" ? json.mimeType : "",
    size: Number.isFinite(size) && size >= 0 ? size : null,
    canDownload: capabilities.canDownload !== false,
    shortcutTargetId:
      typeof shortcut.targetId === "string" && FOLDER_ID.test(shortcut.targetId) ? shortcut.targetId : null,
  };
}

async function readDriveBody(response: DriveResponse, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared >= maxBytes) {
    throw new Error("That file is 25 MB or larger. Attach it as a link instead.");
  }
  const body = response.arrayBuffer
    ? new Uint8Array(await response.arrayBuffer())
    : new Uint8Array(Buffer.from(await response.text(), "binary"));
  if (body.byteLength >= maxBytes) {
    throw new Error("That file is 25 MB or larger. Attach it as a link instead.");
  }
  return body;
}

/**
 * Download one Drive file to attach it. Only files strictly under
 * maxBytes come back: a stored size at/over the cap is refused before
 * downloading, and a Google-native export (no stored size) is checked
 * by content-length and again by the bytes that actually arrived.
 */
export async function downloadDriveFile(
  client: DriveClient,
  fileId: string,
  maxBytes: number,
): Promise<{ name: string; mimeType: string; byteCount: number; body: Uint8Array }> {
  let meta = await readDriveFileMeta(client, fileId);
  if (meta.mimeType === "application/vnd.google-apps.shortcut") {
    if (!meta.shortcutTargetId) throw new Error("That shortcut doesn't point at a file.");
    meta = await readDriveFileMeta(client, meta.shortcutTargetId);
  }
  if (meta.mimeType === FOLDER_MIME) throw new Error("Folders attach as a link.");
  if (!meta.canDownload) throw new Error("Download is turned off for this file. Attach it as a link instead.");

  const call = clientFetch(client);
  const headers = { Authorization: `Bearer ${client.token}` };
  const exported = driveExportFor(meta.mimeType);
  if (meta.mimeType.startsWith("application/vnd.google-apps.") && !exported) {
    throw new Error("This Google file can't be downloaded as an attachment. Attach it as a link instead.");
  }
  if (!exported && meta.size != null && meta.size >= maxBytes) {
    throw new Error("That file is 25 MB or larger. Attach it as a link instead.");
  }
  const url = exported
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(meta.id)}/export?mimeType=${encodeURIComponent(exported.mimeType)}`
    : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(meta.id)}?alt=media&supportsAllDrives=true`;
  const response = await call(url, { headers });
  if (!response.ok) throw new DriveApiError(response.status, await readError(response));
  const body = await readDriveBody(response, maxBytes);
  const name =
    exported && !meta.name.toLowerCase().endsWith(`.${exported.extension}`)
      ? `${meta.name}.${exported.extension}`
      : meta.name;
  return {
    name,
    mimeType: exported?.mimeType || meta.mimeType || "application/octet-stream",
    byteCount: body.byteLength,
    body,
  };
}
