import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { MODEL_FILES, modelFileUrl, type ModelFile } from "./model.ts";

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

/** Every pinned file is present and matches its SHA-256. A bad file is removed so it gets fetched again. */
export async function verifyModel(modelDir: string, files: ModelFile[] = MODEL_FILES): Promise<ModelStatus> {
  let missing = false;
  let corrupt = false;
  for (const file of files) {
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

/**
 * Download the pinned model into `modelDir`: each file to `*.part`, check the pinned SHA-256, then
 * rename into place. Throws on any failure; the caller stays in FTS-only mode and retries later.
 */
export async function downloadModel(
  modelDir: string,
  options: { fetchImpl?: typeof fetch; files?: ModelFile[]; signal?: AbortSignal; urlFor?: (file: ModelFile) => string } = {},
): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const files = options.files ?? MODEL_FILES;
  const urlFor = options.urlFor ?? modelFileUrl;
  for (const file of files) {
    const target = path.join(modelDir, file.path);
    if (fs.existsSync(target) && (await fileSha256(target)) === file.sha256) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const part = `${target}.part`;
    const response = await fetchImpl(urlFor(file), { signal: options.signal, redirect: "follow" });
    if (!response.ok || !response.body) throw new Error(`model download failed: ${response.status} for ${file.path}`);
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
    const sha = hash.digest("hex");
    if (sha !== file.sha256 || (file.bytes !== undefined && bytes !== file.bytes)) {
      fs.rmSync(part, { force: true });
      throw new Error(`model file ${file.path} failed its SHA-256 check`);
    }
    fs.renameSync(part, target);
  }
}

/** Retry schedule over hours: 1 min, 10 min, then hourly. */
export function downloadRetryDelayMs(attempt: number): number {
  if (attempt <= 0) return 60_000;
  if (attempt === 1) return 10 * 60_000;
  return 60 * 60_000;
}
