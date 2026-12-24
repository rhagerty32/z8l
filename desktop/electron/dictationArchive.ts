import fs from "node:fs";
import path from "node:path";
import { createGunzip } from "node:zlib";
import { unzipSync } from "fflate";
import { safeRelativePath } from "./dictationModels.js";

export async function extractDictationArchive(
  archivePath: string,
  destDir: string,
  format: "zip" | "tar" | "tar.gz",
): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true });
  if (format === "zip") {
    extractZip(archivePath, destDir);
    return;
  }
  if (format === "tar.gz") {
    await extractTarGz(archivePath, destDir);
    return;
  }
  await extractTarFile(archivePath, destDir);
}

function extractZip(archivePath: string, destDir: string): void {
  const extracted = unzipSync(new Uint8Array(fs.readFileSync(archivePath)));
  for (const [name, data] of Object.entries(extracted)) {
    const relative = normalizeArchivePath(name);
    if (!relative) continue;
    const target = path.join(destDir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
}

async function extractTarGz(archivePath: string, destDir: string): Promise<void> {
  const tarPath = `${archivePath}.tar`;
  await gunzipFile(archivePath, tarPath);
  try {
    await extractTarFile(tarPath, destDir);
  } finally {
    fs.rmSync(tarPath, { force: true });
  }
}

function gunzipFile(source: string, target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const input = fs.createReadStream(source);
    const output = fs.createWriteStream(target);
    const gunzip = createGunzip();
    input.on("error", reject);
    gunzip.on("error", reject);
    output.on("error", reject);
    output.on("finish", resolve);
    input.pipe(gunzip).pipe(output);
  });
}

async function extractTarFile(tarPath: string, destDir: string): Promise<void> {
  const handle = await fs.promises.open(tarPath, "r");
  try {
    let offset = 0;
    const header = Buffer.alloc(512);
    while (true) {
      const { bytesRead } = await handle.read(header, 0, 512, offset);
      if (bytesRead === 0) break;
      if (bytesRead < 512) throw new Error("The dictation model archive is truncated.");
      offset += 512;
      if (header.every((byte) => byte === 0)) break;
      const name = tarName(header);
      const size = tarSize(header);
      const type = String.fromCharCode(header[156] || 0);
      const relative = normalizeArchivePath(name);
      if (type === "5" || name.endsWith("/")) {
        if (relative) fs.mkdirSync(path.join(destDir, relative), { recursive: true });
      } else if (type === "0" || type === "\0" || type === "") {
        if (!relative) throw new Error(`Unsafe archive path: ${name}`);
        const target = path.join(destDir, relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        await writeTarEntry(handle, offset, size, target);
      }
      offset += paddedTarSize(size);
    }
  } finally {
    await handle.close();
  }
}

async function writeTarEntry(
  handle: fs.promises.FileHandle,
  offset: number,
  size: number,
  target: string,
): Promise<void> {
  const out = await fs.promises.open(target, "w");
  try {
    let remaining = size;
    let position = offset;
    const chunk = Buffer.alloc(64 * 1024);
    while (remaining > 0) {
      const want = Math.min(chunk.length, remaining);
      const { bytesRead } = await handle.read(chunk, 0, want, position);
      if (bytesRead <= 0) throw new Error("The dictation model archive ended early.");
      await out.write(chunk, 0, bytesRead);
      remaining -= bytesRead;
      position += bytesRead;
    }
  } finally {
    await out.close();
  }
}

function tarName(header: Buffer): string {
  const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
  const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
  return prefix ? `${prefix}/${name}` : name;
}

function tarSize(header: Buffer): number {
  const raw = header.subarray(124, 136).toString("utf8").replace(/\0.*$/, "").trim();
  const size = Number.parseInt(raw || "0", 8);
  if (!Number.isFinite(size) || size < 0) throw new Error("The dictation model archive has a bad size.");
  return size;
}

function paddedTarSize(size: number): number {
  return Math.ceil(size / 512) * 512;
}

function normalizeArchivePath(name: string): string | null {
  const relative = name.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!relative) return null;
  if (!safeRelativePath(relative)) throw new Error(`Unsafe archive path: ${name}`);
  return relative;
}
