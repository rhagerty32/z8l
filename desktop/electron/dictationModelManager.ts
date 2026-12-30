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
const VERIFIED_MARKER = ".verified";
const DOWNLOAD_ATTEMPTS = 3;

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
    this.setState("downloading", null, true);

    const staging = `${this.cacheDir}.staging`;
    fs.mkdirSync(staging, { recursive: true });

    try {
      const manifest = await this.loadManifest(signal);
      this.totalBytes = this.totalBytesFor(manifest);
      this.bytesDownloaded = this.stagedBytes(manifest, staging);
      this.emit(true);

      if (manifest.archive) {
        await this.downloadArchive(manifest.archive, staging, signal);
      } else {
        await this.downloadFiles(manifest.files, staging, signal);
      }

      this.setState("verifying", null, true);
      if (!(await this.cacheIsReady(this.verifyFiles(manifest), staging, true))) {
        throw new Error("The downloaded dictation model failed verification.");
      }

      fs.mkdirSync(path.dirname(this.cacheDir), { recursive: true });
      fs.rmSync(this.cacheDir, { recursive: true, force: true });
      fs.renameSync(staging, this.cacheDir);
      this.writeVerifiedMarker(this.verifyFiles(manifest), this.cacheDir);
      this.bytesDownloaded = this.totalBytes;
      this.lastFailureAt = 0;
      this.setState("ready", null, true);
      return this.snapshot();
    } catch (error) {
      const cancelled = signal.aborted || (error instanceof Error && error.name === "AbortError");
      const message = cancelled ? "Download cancelled." : error instanceof Error ? error.message : "Download failed.";
      if (!cancelled) {
        const verification = /SHA-256|verification|wrong size/i.test(message);
        if (verification) fs.rmSync(staging, { recursive: true, force: true });
        this.cleanupParts(this.cacheDir);
        this.lastFailureAt = this.now();
      }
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
    this.clearExtractedStaging(staging, path.basename(archive.path));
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

  private clearExtractedStaging(staging: string, archiveName: string): void {
    if (!fs.existsSync(staging)) return;
    for (const entry of fs.readdirSync(staging)) {
      if (entry === archiveName || entry === `${archiveName}.part`) continue;
      fs.rmSync(path.join(staging, entry), { recursive: true, force: true });
    }
  }

  private async downloadOne(file: DictationModelFile, target: string, signal: AbortSignal): Promise<void> {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const part = `${target}.part`;
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < DOWNLOAD_ATTEMPTS; attempt++) {
      if (signal.aborted) throw abortError();
      try {
        await this.fetchOne(file, part, signal);
        lastError = null;
        break;
      } catch (error) {
        if (signal.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
        lastError = error instanceof Error ? error : new Error("Download failed.");
        if (/SHA-256|wrong size|failed: 4\d\d/.test(lastError.message)) {
          fs.rmSync(part, { force: true });
          throw lastError;
        }
      }
    }
    if (lastError) throw lastError;
    const bytes = fs.existsSync(part) ? fs.statSync(part).size : 0;
    const sha = await fileSha256(part);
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

  private async fetchOne(file: DictationModelFile, part: string, signal: AbortSignal): Promise<void> {
    const offset = fs.existsSync(part) ? fs.statSync(part).size : 0;
    if (file.bytes !== undefined && offset === file.bytes) return;
    if (file.bytes !== undefined && offset > file.bytes) fs.rmSync(part, { force: true });
    const start = fs.existsSync(part) ? fs.statSync(part).size : 0;
    const headers: Record<string, string> = { ...FETCH_HEADERS };
    if (start > 0) headers.Range = `bytes=${start}-`;
    const response = await this.fetchImpl(parakeetModelFileUrl(this.baseUrl, file.path), {
      signal,
      redirect: "follow",
      headers,
    });
    const resumed = start > 0 && response.status === 206;
    if (!response.ok || !response.body || (start > 0 && !resumed && response.status !== 200)) {
      throw new Error(`Dictation model download failed: ${response.status} for ${file.path}`);
    }
    if (!resumed && start > 0) {
      this.bytesDownloaded = Math.max(0, this.bytesDownloaded - start);
    }
    const fd = fs.openSync(part, resumed ? "a" : "w");
    try {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        fs.writeSync(fd, value);
        this.bytesDownloaded += value.byteLength;
        this.emit();
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  private verifyFiles(manifest: DictationModelManifest): DictationModelFile[] {
    return manifest.files.length > 0 ? manifest.files : PARAKEET_TDT_V3_FILES;
  }

  private async cacheIsReady(files: DictationModelFile[], root = this.cacheDir, forceHash = false): Promise<boolean> {
    if (files.length === 0) return false;
    for (const file of files) {
      if (!fs.existsSync(path.join(root, file.path))) return false;
    }
    if (!forceHash && this.verifiedMarkerMatches(files, root)) return true;
    for (const file of files) {
      if (!file.sha256) continue;
      const sha = await fileSha256(path.join(root, file.path));
      if (sha !== file.sha256) return false;
    }
    this.writeVerifiedMarker(files, root);
    return true;
  }

  private verifiedMarkerMatches(files: DictationModelFile[], root: string): boolean {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(root, VERIFIED_MARKER), "utf8")) as {
        files?: Record<string, string>;
      };
      if (!raw.files) return false;
      for (const file of files) {
        const identity = fileIdentity(path.join(root, file.path));
        if (!identity || raw.files[file.path] !== identity) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  private writeVerifiedMarker(files: DictationModelFile[], root: string): void {
    const recorded: Record<string, string> = {};
    for (const file of files) {
      const identity = fileIdentity(path.join(root, file.path));
      if (!identity) return;
      recorded[file.path] = identity;
    }
    fs.writeFileSync(path.join(root, VERIFIED_MARKER), JSON.stringify({ files: recorded }));
  }

  private stagedBytes(manifest: DictationModelManifest, staging: string): number {
    if (manifest.archive) {
      const archivePath = path.join(staging, path.basename(manifest.archive.path));
      const part = `${archivePath}.part`;
      if (fs.existsSync(archivePath)) return fs.statSync(archivePath).size;
      if (fs.existsSync(part)) return fs.statSync(part).size;
      return 0;
    }
    let total = 0;
    for (const file of manifest.files) {
      const target = path.join(staging, file.path);
      const part = `${target}.part`;
      if (fs.existsSync(target)) total += fs.statSync(target).size;
      else if (fs.existsSync(part)) total += fs.statSync(part).size;
    }
    return total;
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

function fileIdentity(file: string): string | null {
  try {
    const stat = fs.statSync(file);
    return `${stat.size}:${stat.mtimeMs}:${stat.ino}`;
  } catch {
    return null;
  }
}

function abortError(): Error {
  const error = new Error("Download cancelled.");
  error.name = "AbortError";
  return error;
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
