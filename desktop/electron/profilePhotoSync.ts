import { createHash } from "node:crypto";
import { timedFetch } from "./fetchTimeout.js";
import fs from "node:fs";
import path from "node:path";
import { PeopleAPIClient } from "./peopleApi.js";
import { avatarsDir } from "./paths.js";

export const AVATAR_SCHEME = "z8l-avatar";

export type CachedPhoto = {
  email: string;
  pictureURL: string;
  fetchedAt: number;
};

type AvatarRecord = {
  fetchedAt: number;
  remoteURL: string;
  fileName: string;
};

const OWN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const OTHER_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const FILE_NAME = /^[a-f0-9]{64}\.(jpg|png)$/;
const AVATAR_CACHE_MAX_BYTES = 32 * 1024 * 1024;

let index: Record<string, AvatarRecord> | null = null;
let directoryCache: Record<string, string> = {};
let directoryFetchedAt = 0;

function indexPath(): string {
  return path.join(avatarsDir(), "index.json");
}

function loadIndex(): Record<string, AvatarRecord> {
  if (index) return index;
  try {
    index = JSON.parse(fs.readFileSync(indexPath(), "utf8")) as Record<string, AvatarRecord>;
  } catch {
    index = {};
  }
  return index;
}

function saveIndex(): void {
  const current = loadIndex();
  fs.writeFileSync(indexPath(), JSON.stringify(current), { mode: 0o600 });
}

function fileStem(email: string): string {
  return createHash("sha256").update(email.toLowerCase()).digest("hex");
}

export function avatarPictureURL(fileName: string): string {
  return `${AVATAR_SCHEME}://local/${fileName}`;
}

export function isPlaceholderPhoto(url: string): boolean {
  return url.includes("default-user") || url.includes("/AAAAAAAAAAI/");
}

export function sizedPhotoURL(raw: string): string {
  return raw.replace(/=s\d+/, "=s256");
}

function needsFetch(email: string, maxAge: number): boolean {
  const key = email.toLowerCase();
  const record = loadIndex()[key];
  if (!record) return true;
  if (Date.now() - record.fetchedAt >= maxAge) return true;
  // A recorded miss has no file. Do not ask Google again until the record is old.
  if (!record.fileName) return false;
  const file = path.join(avatarsDir(), record.fileName);
  return !fs.existsSync(file);
}

function rememberMiss(email: string): void {
  const key = email.toLowerCase();
  loadIndex()[key] = { fetchedAt: Date.now(), remoteURL: "", fileName: "" };
}

function savePhoto(email: string, data: Buffer, contentType: string, remoteURL: string): CachedPhoto | null {
  if (data.length <= 32) return null;
  const key = email.toLowerCase();
  const ext = contentType.includes("png") ? "png" : "jpg";
  const fileName = `${fileStem(key)}.${ext}`;
  const file = path.join(avatarsDir(), fileName);
  try {
    fs.writeFileSync(file, data, { mode: 0o600 });
  } catch (error) {
    console.log("[z8l] avatar save failed:", error instanceof Error ? error.message : error);
    return null;
  }
  const fetchedAt = Date.now();
  loadIndex()[key] = { fetchedAt, remoteURL, fileName };
  saveIndex();
  evictAvatarCache();
  return { email: key, pictureURL: avatarPictureURL(fileName), fetchedAt };
}

function evictAvatarCache(): void {
  const snapshot = loadIndex();
  const files = Object.entries(snapshot)
    .filter(([, record]) => record.fileName && FILE_NAME.test(record.fileName))
    .map(([email, record]) => {
      const file = path.join(avatarsDir(), record.fileName);
      let bytes = 0;
      try {
        bytes = fs.statSync(file).size;
      } catch {
        bytes = 0;
      }
      return { email, file, bytes, fetchedAt: record.fetchedAt };
    })
    .sort((a, b) => a.fetchedAt - b.fetchedAt);
  let total = files.reduce((sum, item) => sum + item.bytes, 0);
  for (const item of files) {
    if (total <= AVATAR_CACHE_MAX_BYTES) break;
    try {
      fs.rmSync(item.file, { force: true });
    } catch {
      /* already gone */
    }
    snapshot[item.email] = { fetchedAt: item.fetchedAt, remoteURL: "", fileName: "" };
    total -= item.bytes;
  }
  saveIndex();
}

function cachedDirectoryIfFresh(maxAge: number): Record<string, string> | null {
  if (maxAge === Infinity) {
    return Object.keys(directoryCache).length ? directoryCache : null;
  }
  if (!directoryFetchedAt || Date.now() - directoryFetchedAt >= maxAge) return null;
  return Object.keys(directoryCache).length ? directoryCache : null;
}

function storeDirectory(map: Record<string, string>): void {
  directoryCache = map;
  directoryFetchedAt = Date.now();
}

async function listedDirectory(
  client: PeopleAPIClient,
): Promise<{ photos: Record<string, string>; names: Record<string, string>; saved: string[] }> {
  const cached = cachedDirectoryIfFresh(OTHER_MAX_AGE_MS);
  if (cached) return { photos: cached, names: {}, saved: [] };
  try {
    const fresh = await client.directory();
    if (Object.keys(fresh.photos).length > 0) {
      storeDirectory(fresh.photos);
      return fresh;
    }
    return { photos: cachedDirectoryIfFresh(Infinity) ?? {}, names: fresh.names, saved: fresh.saved };
  } catch (error) {
    console.log("[z8l] people directory failed:", error instanceof Error ? error.message : error);
    return { photos: cachedDirectoryIfFresh(Infinity) ?? {}, names: {}, saved: [] };
  }
}

async function download(email: string, remoteURL: string): Promise<CachedPhoto | null> {
  const url = sizedPhotoURL(remoteURL);
  try {
    const response = await timedFetch(url, {
      headers: { "User-Agent": "z8l/0.1" },
      redirect: "follow",
    });
    if (!response.ok) return null;
    const type = response.headers.get("content-type") ?? "";
    const data = Buffer.from(await response.arrayBuffer());
    return savePhoto(email, data, type, remoteURL);
  } catch {
    return null;
  }
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

export const ProfilePhotoSync = {
  hydrate(): CachedPhoto[] {
    const snapshot = loadIndex();
    const hits: CachedPhoto[] = [];
    for (const [email, record] of Object.entries(snapshot)) {
      if (!record.fileName || !FILE_NAME.test(record.fileName)) continue;
      const file = path.join(avatarsDir(), record.fileName);
      if (!fs.existsSync(file)) continue;
      hits.push({
        email,
        pictureURL: avatarPictureURL(record.fileName),
        fetchedAt: record.fetchedAt,
      });
    }
    return hits;
  },

  async refresh(args: {
    accountEmail: string;
    accessToken: string;
    pictureURL?: string;
    emails: string[];
  }): Promise<{ photos: CachedPhoto[]; names: Record<string, string>; saved: string[] }> {
    const client = new PeopleAPIClient(args.accessToken);
    const remote: Record<string, string> = {};
    let names: Record<string, string> = {};
    let saved: string[] = [];
    const own = args.accountEmail.toLowerCase();
    const wanted = new Set([...args.emails.map((email) => email.toLowerCase()), own]);

    if (needsFetch(own, OWN_MAX_AGE_MS)) {
      const sessionPicture = args.pictureURL?.trim();
      if (sessionPicture && !isPlaceholderPhoto(sessionPicture)) {
        remote[own] = sessionPicture;
      }
      try {
        const info = await client.userInfo();
        const picture = info.picture?.trim();
        if (picture && !isPlaceholderPhoto(picture)) {
          remote[(info.email ?? own).toLowerCase()] = picture;
        }
      } catch (error) {
        console.log("[z8l] userinfo picture failed:", error instanceof Error ? error.message : error);
      }
    }

    const othersNeedFetch = [...wanted].some(
      (email) => email !== own && needsFetch(email, OTHER_MAX_AGE_MS),
    );
    if (othersNeedFetch) {
      const directory = await listedDirectory(client);
      names = directory.names;
      saved = directory.saved;
      for (const [email, url] of Object.entries(directory.photos)) {
        if (remote[email] || isPlaceholderPhoto(url)) continue;
        remote[email] = url;
      }
    }

    const jobs = [...wanted]
      .map((email) => {
        const remoteURL = remote[email];
        const maxAge = email === own ? OWN_MAX_AGE_MS : OTHER_MAX_AGE_MS;
        if (!remoteURL || !needsFetch(email, maxAge)) return null;
        return { email, remoteURL };
      })
      .filter((job): job is { email: string; remoteURL: string } => Boolean(job));

    const downloaded = await mapPool(jobs, 6, (job) => download(job.email, job.remoteURL));

    // Contacts and Other contacts already listed above. Search covers an address the list did not return.
    const missing = [...wanted].filter((email) => email !== own && !remote[email] && needsFetch(email, OTHER_MAX_AGE_MS)).slice(0, 12);
    const looked = await mapPool(missing, 4, async (email) => ({ email, result: await client.lookupPhoto(email) }));
    const extras: { email: string; remoteURL: string }[] = [];
    let missed = false;
    for (const item of looked) {
      if (item.result.kind === "stop") break;
      if (item.result.kind === "none") {
        rememberMiss(item.email);
        missed = true;
        continue;
      }
      extras.push({ email: item.email, remoteURL: item.result.url });
    }
    if (missed) saveIndex();
    const searched = await mapPool(extras, 4, (job) => download(job.email, job.remoteURL));

    return {
      photos: [...downloaded, ...searched].filter((hit): hit is CachedPhoto => Boolean(hit)),
      names,
      saved,
    };
  },
};

export function avatarFileForRequest(requestURL: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(requestURL);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${AVATAR_SCHEME}:`) return null;
  const fileName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  if (!FILE_NAME.test(fileName)) return null;
  const file = path.join(avatarsDir(), fileName);
  if (!fs.existsSync(file)) return null;
  return file;
}
