import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { extractDictationArchive } from "./dictationArchive.js";
import {
  PARAKEET_TDT_V3_FILES,
  PARAKEET_TDT_V3_MANIFEST,
  parseDictationModelManifest,
  parakeetManifestUrl,
  parakeetMirrorBaseUrl,
  parakeetModelFileUrl,
  safeRelativePath,
  type DictationModelArchive,
  type DictationModelFile,
  type DictationModelManifest,
} from "./dictationModels.js";
import type { DictationModelState } from "./dictationEngine.js";

export type DictationModelProgress = {
  state: DictationModelState;
  bytesDownloaded: number;
  totalBytes: number;
  percent: number;
  error: string | null;
};

export type DictationModelManagerOptions = {
  cacheDir: string;
  baseUrl?: string;
  manifest?: DictationModelManifest;
  fetchImpl?: typeof fetch;
  now?: () => number;
  progressIntervalMs?: number;
  onProgress?: (progress: DictationModelProgress) => void;
};

const DEFAULT_PROGRESS_MS = 200;
const FETCH_HEADERS = { "user-agent": "z8l-desktop" };

export class DictationModelManager {
  readonly cacheDir: string;
  private readonly baseUrl: string;
  private readonly builtInManifest: DictationModelManifest;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly progressIntervalMs: number;
  private readonly onProgress?: (progress: DictationModelProgress) => void;
  private state: DictationModelState = "idle";
  private bytesDownloaded = 0;
  private totalBytes = 0;
  private error: string | null = null;
  private lastEmit = 0;
  private inflight: Promise<DictationModelProgress> | null = null;
  private abort: AbortController | null = null;
  private lastFailureAt = 0;

  constructor(options: DictationModelManagerOptions) {
    this.cacheDir = options.cacheDir;
    this.baseUrl = (options.baseUrl ?? parakeetMirrorBaseUrl()).replace(/\/+$/, "");
    this.builtInManifest = options.manifest ?? PARAKEET_TDT_V3_MANIFEST;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.progressIntervalMs = options.progressIntervalMs ?? DEFAULT_PROGRESS_MS;
    this.onProgress = options.onProgress;
  }

  snapshot(): DictationModelProgress {
    const percent = this.totalBytes > 0 ? Math.min(100, (this.bytesDownloaded / this.totalBytes) * 100) : this.state === "ready" ? 100 : 0;
    return {
      state: this.state,
      bytesDownloaded: this.bytesDownloaded,
      totalBytes: this.totalBytes,
      percent,
      error: this.error,
    };
  }

  failedRecently(windowMs = 10 * 60_000): boolean {
    return this.lastFailureAt > 0 && this.now() - this.lastFailureAt < windowMs;
  }

  modelDir(): string {
    return this.cacheDir;
  }

  async refresh(): Promise<DictationModelProgress> {
    if (this.state === "downloading" || this.state === "verifying") return this.snapshot();
    const ready = await this.cacheIsReady(this.verifyFiles(this.builtInManifest));
    this.setState(ready ? "ready" : this.state === "error" ? "error" : "idle", ready ? null : this.error);
    if (ready) {
      this.bytesDownloaded = this.totalBytesFor(this.builtInManifest);
      this.totalBytes = this.bytesDownloaded;
    }
    return this.snapshot();
  }

  async ensureDownloaded(): Promise<DictationModelProgress> {
    if (this.inflight) return this.inflight;
    this.inflight = this.downloadOnce().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  cancel(): void {
    this.abort?.abort();
  }

  async remove(): Promise<DictationModelProgress> {
    this.cancel();
    if (this.inflight) {
      try {
        await this.inflight;
      } catch {
        /* download already failed or cancelled */
      }
    }
    fs.rmSync(this.cacheDir, { recursive: true, force: true });
    fs.rmSync(`${this.cacheDir}.staging`, { recursive: true, force: true });
    this.bytesDownloaded = 0;
    this.totalBytes = 0;
    this.lastFailureAt = 0;
    this.setState("idle", null, true);
    return this.snapshot();
  }

  private async downloadOnce(): Promise<DictationModelProgress> {
    const current = await this.refresh();
    if (current.state === "ready") return current;

    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.error = null;
    this.bytesDownloaded = 0;
    this.setState("downloading", null, true);

    const staging = `${this.cacheDir}.staging`;
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(staging, { recursive: true });

    try {
      const manifest = await this.loadManifest(signal);
      this.totalBytes = this.totalBytesFor(manifest);
      this.emit(true);

      if (manifest.archive) {
        await this.downloadArchive(manifest.archive, staging, signal);
      } else {
        await this.downloadFiles(manifest.files, staging, signal);
      }

      this.setState("verifying", null, true);
      if (!(await this.cacheIsReady(this.verifyFiles(manifest), staging))) {
        throw new Error("The downloaded dictation model failed verification.");
      }

      fs.mkdirSync(path.dirname(this.cacheDir), { recursive: true });
      fs.rmSync(this.cacheDir, { recursive: true, force: true });
      fs.renameSync(staging, this.cacheDir);
      this.bytesDownloaded = this.totalBytes;
      this.lastFailureAt = 0;
      this.setState("ready", null, true);
      return this.snapshot();
    } catch (error) {
      fs.rmSync(staging, { recursive: true, force: true });
      this.cleanupParts(this.cacheDir);
      const cancelled = signal.aborted || (error instanceof Error && error.name === "AbortError");
      const message = cancelled ? "Download cancelled." : error instanceof Error ? error.message : "Download failed.";
      if (!cancelled) this.lastFailureAt = this.now();
      this.setState(cancelled ? "idle" : "error", cancelled ? null : message, true);
      if (cancelled) return this.snapshot();
      throw error instanceof Error ? error : new Error(message);
    } finally {
      this.abort = null;
    }
  }

  private async loadManifest(signal: AbortSignal): Promise<DictationModelManifest> {
    try {
      const response = await this.fetchImpl(parakeetManifestUrl(this.baseUrl), {
        signal,
        redirect: "follow",
        headers: FETCH_HEADERS,
      });
      if (!response.ok) return this.builtInManifest;
      const parsed = parseDictationModelManifest(await response.json());
      if (!parsed) return this.builtInManifest;
      if (parsed.files.length === 0) parsed.files = this.builtInManifest.files;
      return parsed;
    } catch (error) {
      if (signal.aborted) throw error;
      return this.builtInManifest;
    }
  }

  private async downloadFiles(files: DictationModelFile[], staging: string, signal: AbortSignal): Promise<void> {
    for (const file of files) {
      if (!safeRelativePath(file.path)) throw new Error(`Unsafe model path: ${file.path}`);
      await this.downloadOne(file, path.join(staging, file.path), signal);
    }
  }

  private async downloadArchive(archive: DictationModelArchive, staging: string, signal: AbortSignal): Promise<void> {
    const archivePath = path.join(staging, path.basename(archive.path));
    await this.downloadOne(
      { path: archive.path, sha256: archive.sha256, bytes: archive.bytes },
      archivePath,
      signal,
    );
    this.setState("verifying", null, true);
    const format = archive.format ?? guessArchiveFormat(archive.path);
    await extractDictationArchive(archivePath, staging, format);
    fs.rmSync(archivePath, { force: true });
  }

  private async downloadOne(file: DictationModelFile, target: string, signal: AbortSignal): Promise<void> {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const part = `${target}.part`;
    fs.rmSync(part, { force: true });
    const response = await this.fetchImpl(parakeetModelFileUrl(this.baseUrl, file.path), {
      signal,
      redirect: "follow",
      headers: FETCH_HEADERS,
    });
    if (!response.ok || !response.body) {
      throw new Error(`Dictation model download failed: ${response.status} for ${file.path}`);
    }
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
        this.bytesDownloaded += value.byteLength;
        this.emit();
        if (!out.write(value)) await new Promise<void>((resolve) => out.once("drain", () => resolve()));
      }
      await new Promise<void>((resolve, reject) => out.end((error?: Error | null) => (error ? reject(error) : resolve())));
    } catch (error) {
      out.destroy();
      fs.rmSync(part, { force: true });
      throw error;
    }
    const sha = hash.digest("hex");
    if (file.sha256 && sha !== file.sha256) {
      fs.rmSync(part, { force: true });
      throw new Error(`Dictation model file ${file.path} failed its SHA-256 check.`);
    }
    if (file.bytes !== undefined && bytes !== file.bytes) {
      fs.rmSync(part, { force: true });
      throw new Error(`Dictation model file ${file.path} has the wrong size.`);
    }
    fs.renameSync(part, target);
  }

  private verifyFiles(manifest: DictationModelManifest): DictationModelFile[] {
    return manifest.files.length > 0 ? manifest.files : PARAKEET_TDT_V3_FILES;
  }

  private async cacheIsReady(files: DictationModelFile[], root = this.cacheDir): Promise<boolean> {
    for (const file of files) {
      const target = path.join(root, file.path);
      if (!fs.existsSync(target)) return false;
      if (!file.sha256) continue;
      const sha = await fileSha256(target);
      if (sha !== file.sha256) return false;
    }
    return files.length > 0;
  }

  private totalBytesFor(manifest: DictationModelManifest): number {
    if (manifest.archive?.bytes) return manifest.archive.bytes;
    return manifest.files.reduce((sum, file) => sum + (file.bytes ?? 0), 0);
  }

  private cleanupParts(dir: string): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const next = path.join(dir, entry.name);
      if (entry.isDirectory()) this.cleanupParts(next);
      else if (entry.name.endsWith(".part")) fs.rmSync(next, { force: true });
    }
  }

  private setState(state: DictationModelState, error: string | null, force = false): void {
    this.state = state;
    this.error = error;
    this.emit(force);
  }

  private emit(force = false): void {
    const now = this.now();
    if (!force && now - this.lastEmit < this.progressIntervalMs) return;
    this.lastEmit = now;
    this.onProgress?.(this.snapshot());
  }
}

async function fileSha256(file: string): Promise<string | null> {
  try {
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
    return hash.digest("hex");
  } catch {
    return null;
  }
}

function guessArchiveFormat(name: string): "zip" | "tar" | "tar.gz" {
  if (name.endsWith(".tar.gz") || name.endsWith(".tgz")) return "tar.gz";
  if (name.endsWith(".tar")) return "tar";
  return "zip";
}

let singleton: DictationModelManager | null = null;

export function getDictationModelManager(cacheDir: string, onProgress?: (progress: DictationModelProgress) => void): DictationModelManager {
  if (!singleton || singleton.cacheDir !== cacheDir) {
    singleton = new DictationModelManager({ cacheDir, onProgress });
  }
  return singleton;
}

export function resetDictationModelManagerForTests(): void {
  singleton = null;
}
