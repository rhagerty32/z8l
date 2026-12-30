import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createGunzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { DEFAULT_MODEL, modelTarballUrl, type ModelFile, type ModelSpec } from "./model.ts";

export type ModelStatus = "ready" | "missing" | "corrupt";

async function fileSha256(file: string): Promise<string | null> {
  try {
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
    return hash.digest("hex");
  } catch {
    return null;
  }
}

function filesOf(specOrFiles: ModelSpec | ModelFile[]): ModelFile[] {
  return Array.isArray(specOrFiles) ? specOrFiles : specOrFiles.files;
}

/** Every pinned file is present and matches its SHA-256. A bad file is removed so it gets fetched again. */
export async function verifyModel(
  modelDir: string,
  specOrFiles: ModelSpec | ModelFile[] = DEFAULT_MODEL,
): Promise<ModelStatus> {
  let missing = false;
  let corrupt = false;
  for (const file of filesOf(specOrFiles)) {
    const target = path.join(modelDir, file.path);
    if (!fs.existsSync(target)) {
      missing = true;
      continue;
    }
    const sha = await fileSha256(target);
    if (sha !== file.sha256) {
      corrupt = true;
      try {
        fs.rmSync(target, { force: true });
      } catch {
        // Leave it; the next verify will report it again.
      }
    }
  }
  return corrupt ? "corrupt" : missing ? "missing" : "ready";
}

/** Stream `url` to `part`, hashing as it lands. Throws (and removes `part`) on any failure. */
async function fetchToPart(
  url: string,
  part: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<{ sha256: string; bytes: number }> {
  const response = await fetchImpl(url, { signal, redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`model download failed: ${response.status} for ${url}`);
  const hash = createHash("sha256");
  const out = fs.createWriteStream(part);
  let bytes = 0;
  try {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      bytes += value.byteLength;
      if (!out.write(value)) await new Promise<void>((resolve) => out.once("drain", () => resolve()));
    }
    await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => (error ? reject(error) : resolve())));
  } catch (error) {
    out.destroy();
    fs.rmSync(part, { force: true });
    throw error;
  }
  return { sha256: hash.digest("hex"), bytes };
}

function tarString(block: Buffer, start: number, length: number): string {
  const end = block.indexOf(0, start);
  return block.toString("utf8", start, end === -1 || end > start + length ? start + length : end);
}

function tarOctal(block: Buffer, start: number, length: number): number {
  const raw = block.toString("ascii", start, start + length).replace(/\0.*$/, "").trim();
  const value = Number.parseInt(raw || "0", 8);
  if (!Number.isFinite(value) || value < 0) throw new Error("model tarball has a bad entry size");
  return value;
}

/**
 * Extract the pinned files from an uncompressed tar at `tarFile` into `modelDir`. Only entries
 * named in `files` are written (each to `*.part`, hash-checked, then renamed into place); anything
 * else in the archive is skipped, so a tampered tarball cannot write outside the model folder.
 * Throws if a pinned file is absent or fails its SHA-256.
 */
export function extractModelTar(tarFile: string, modelDir: string, files: ModelFile[]): void {
  const wanted = new Map(files.map((file) => [file.path, file]));
  const found = new Set<string>();
  const fd = fs.openSync(tarFile, "r");
  try {
    const header = Buffer.alloc(512);
    let offset = 0;
    let longName: string | null = null;
    for (;;) {
      const read = fs.readSync(fd, header, 0, 512, offset);
      if (read < 512 || header.every((byte) => byte === 0)) break;
      const size = tarOctal(header, 124, 12);
      const type = String.fromCharCode(header[156] ?? 0);
      const prefix = tarString(header, 345, 155);
      const name = longName ?? (prefix ? `${prefix}/${tarString(header, 0, 100)}` : tarString(header, 0, 100));
      longName = null;
      const dataStart = offset + 512;
      offset = dataStart + Math.ceil(size / 512) * 512;
      if (type === "L") {
        // GNU longname: the payload names the next entry.
        const buf = Buffer.alloc(size);
        fs.readSync(fd, buf, 0, size, dataStart);
        longName = buf.toString("utf8").replace(/\0.*$/, "");
        continue;
      }
      if (type !== "0" && type !== "\0") continue; // Directories, pax headers, links: nothing to write.
      const file = wanted.get(name);
      if (!file) continue;
      const target = path.join(modelDir, file.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const part = `${target}.part`;
      const hash = createHash("sha256");
      const out = fs.openSync(part, "w");
      try {
        const chunk = Buffer.alloc(1024 * 1024);
        let remaining = size;
        let at = dataStart;
        while (remaining > 0) {
          const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, remaining), at);
          if (n === 0) throw new Error(`model tarball ends inside ${file.path}`);
          hash.update(chunk.subarray(0, n));
          fs.writeSync(out, chunk, 0, n);
          at += n;
          remaining -= n;
        }
      } finally {
        fs.closeSync(out);
      }
      if (hash.digest("hex") !== file.sha256 || (file.bytes !== undefined && size !== file.bytes)) {
        fs.rmSync(part, { force: true });
        throw new Error(`model file ${file.path} failed its SHA-256 check`);
      }
      fs.renameSync(part, target);
      found.add(file.path);
    }
  } finally {
    fs.closeSync(fd);
  }
  for (const file of files) {
    if (!found.has(file.path)) throw new Error(`model tarball is missing ${file.path}`);
  }
}

/**
 * Download the pinned model tarball from the z8l-models GitHub release into `modelDir`: fetch to
 * `*.part`, check the tarball SHA-256 and size, gunzip, then extract with per-file SHA-256 checks
 * (see extractModelTar). Already-verified files are left alone and no download happens when the
 * model is complete. Throws on any failure; the caller stays in FTS-only mode and retries later.
 */
export async function downloadModel(
  modelDir: string,
  spec: ModelSpec = DEFAULT_MODEL,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; url?: string } = {},
): Promise<void> {
  if ((await verifyModel(modelDir, spec)) === "ready") return;
  fs.mkdirSync(modelDir, { recursive: true });
  const tarballPart = path.join(modelDir, `${spec.releaseAsset}.part`);
  const tarPart = path.join(modelDir, `${spec.releaseAsset}.tar.part`);
  try {
    const { sha256, bytes } = await fetchToPart(
      options.url ?? modelTarballUrl(spec),
      tarballPart,
      options.fetchImpl ?? fetch,
      options.signal,
    );
    if (sha256 !== spec.tarballSha256 || bytes !== spec.tarballBytes) {
      throw new Error(`model tarball ${spec.releaseAsset} failed its SHA-256 check`);
    }
    await pipeline(fs.createReadStream(tarballPart), createGunzip(), fs.createWriteStream(tarPart));
    extractModelTar(tarPart, modelDir, spec.files);
  } finally {
    fs.rmSync(tarballPart, { force: true });
    fs.rmSync(tarPart, { force: true });
  }
}

/** Retry schedule over hours: 1 min, 10 min, then hourly. */
export function downloadRetryDelayMs(attempt: number): number {
  if (attempt <= 0) return 60_000;
  if (attempt === 1) return 10 * 60_000;
  return 60 * 60_000;
}
