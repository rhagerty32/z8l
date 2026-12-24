import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import { net, systemPreferences, type Session } from "electron";
import { helperBinary } from "./config.js";
import { userDataDir } from "./paths.js";
import { parakeetModelCacheDir } from "./dictationModels.js";
import {
  getDictationModelManager,
  type DictationModelProgress,
} from "./dictationModelManager.js";
import {
  dictationEngineLabel,
  parakeetDownloadLabel,
  selectDictationEngine,
  shouldStartParakeetDownload,
  type DictationEngineName,
} from "./dictationEngine.js";
import {
  encodeEndFrame,
  encodePcmFrame,
  foldDictation,
  microphoneGate,
  parseDictationLine,
  type DictationFold,
} from "./speechProtocol.js";

export type DictationStatus = { available: boolean; help: string };

export type DictationUiEvent =
  | { type: "ready" }
  | { type: "phase"; message: string; progress?: number }
  | { type: "update"; text: string; stable: string }
  | { type: "error"; message: string }
  | { type: "end" };

export type DictationStart = { ok: true } | { ok: false; help: string; openMicrophoneSettings?: boolean };

export type DictationModelStatus = DictationModelProgress & {
  engine: DictationEngineName;
  engineLabel: string;
  downloadLabel: string | null;
};

const MISSING =
  "On-device dictation is not built. Run npm run build:speech. This needs Xcode on this Mac.";

let child: ChildProcessWithoutNullStreams | null = null;
let fold: DictationFold = { stable: "" };
let allowMicrophone = false;
let killTimer: ReturnType<typeof setTimeout> | null = null;
let stdout = "";
let closing = false;
let sessionEngine: DictationEngineName = "apple";
let sessionReady = false;
let parakeetStartFailed = false;
let modelBroadcast: ((status: DictationModelStatus) => void) | null = null;

export function dictationMicrophoneOpen(): boolean {
  return allowMicrophone;
}

export function installDictationPermissions(ses: Session) {
  ses.setPermissionCheckHandler((_webContents, permission) => {
    if (permission === "media") return allowMicrophone;
    return true;
  });
  ses.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === "media") {
      callback(allowMicrophone);
      return;
    }
    callback(true);
  });
}

export function bindDictationModelBroadcast(send: (status: DictationModelStatus) => void) {
  modelBroadcast = send;
}

function helperPath(): string {
  return helperBinary("z8l-speech");
}

function modelManager() {
  return getDictationModelManager(parakeetModelCacheDir(userDataDir()), (progress) => {
    modelBroadcast?.(decorateModelStatus(progress));
  });
}

function decorateModelStatus(
  progress: DictationModelProgress,
  preference: "enhanced" | "apple" = "enhanced",
): DictationModelStatus {
  const choice = selectDictationEngine({
    preference,
    modelState: progress.state,
    parakeetStartFailed,
  });
  return {
    ...progress,
    engine: choice.engine,
    engineLabel: dictationEngineLabel(choice.engine),
    downloadLabel:
      progress.state === "downloading" || progress.state === "verifying"
        ? parakeetDownloadLabel(progress.state === "verifying" ? 100 : progress.percent)
        : null,
  };
}

export async function dictationModelStatus(
  preference: "enhanced" | "apple" = "enhanced",
): Promise<DictationModelStatus> {
  const manager = modelManager();
  const progress = await manager.refresh();
  return decorateModelStatus(progress, preference);
}

export async function downloadDictationModel(): Promise<DictationModelStatus> {
  const manager = modelManager();
  try {
    await manager.ensureDownloaded();
  } catch {
    /* status carries the error */
  }
  return decorateModelStatus(manager.snapshot());
}

export async function cancelDictationModelDownload(): Promise<DictationModelStatus> {
  const manager = modelManager();
  manager.cancel();
  return decorateModelStatus(manager.snapshot());
}

export async function removeDictationModel(): Promise<DictationModelStatus> {
  const manager = modelManager();
  const progress = await manager.remove();
  parakeetStartFailed = false;
  return decorateModelStatus(progress);
}

function maybeStartBackgroundDownload() {
  const manager = modelManager();
  const progress = manager.snapshot();
  if (
    !shouldStartParakeetDownload({
      modelState: progress.state,
      online: net.isOnline(),
      failedRecently: manager.failedRecently(),
    })
  ) {
    return;
  }
  void manager.ensureDownloaded().catch(() => undefined);
}

function clearKillTimer() {
  if (!killTimer) return;
  clearTimeout(killTimer);
  killTimer = null;
}

export function stopDictation() {
  const current = child;
  allowMicrophone = false;
  closing = true;
  sessionReady = false;
  if (!current) return;
  child = null;
  clearKillTimer();
  try {
    current.stdin.write(encodeEndFrame());
    current.stdin.end();
  } catch {
    /* stdin already closed */
  }
  killTimer = setTimeout(() => {
    if (current.exitCode == null && current.signalCode == null) current.kill("SIGKILL");
  }, 3000);
}

function bytesFrom(payload: unknown): Uint8Array | null {
  if (payload instanceof Uint8Array) return payload;
  if (payload instanceof ArrayBuffer) return new Uint8Array(payload);
  return null;
}

export function writeDictationPcm(payload: unknown) {
  const current = child;
  const bytes = bytesFrom(payload);
  if (!current || !bytes || bytes.byteLength === 0 || bytes.byteLength % 4 !== 0) return;
  const samples = new Float32Array(bytes.byteLength / 4);
  new Uint8Array(samples.buffer).set(bytes);
  try {
    current.stdin.write(encodePcmFrame(samples));
  } catch {
    /* helper already closed stdin */
  }
}

async function microphoneAllowed(): Promise<DictationStart> {
  if (process.platform !== "darwin") return { ok: false, help: "Dictation runs on macOS." };
  const status = systemPreferences.getMediaAccessStatus("microphone");
  if (microphoneGate(status, null) === "allow") return { ok: true };
  if (microphoneGate(status, null) === "settings") {
    return {
      ok: false,
      help: "The microphone is off for z8l. Turn it on in System Settings, Privacy & Security, Microphone.",
      openMicrophoneSettings: true,
    };
  }
  // not-determined/unknown: trigger the native prompt. If it resolves false
  // with no prompt shown, macOS attributed the request to a responsible
  // process that cannot prompt (a dev build exec-ed from a terminal) — the
  // z8l toggle can already be on, so opening Settings would loop. Proceed
  // and let getUserMedia decide; the renderer surfaces its real error.
  const granted = await systemPreferences.askForMediaAccess("microphone");
  const after = systemPreferences.getMediaAccessStatus("microphone");
  if (microphoneGate(after, granted) === "settings") {
    return {
      ok: false,
      help: "The microphone is off for z8l. Turn it on in System Settings, Privacy & Security, Microphone.",
      openMicrophoneSettings: true,
    };
  }
  return { ok: true };
}

function helperArgs(engine: DictationEngineName): string[] {
  if (engine !== "parakeet") return [];
  return ["--engine", "parakeet", "--model-dir", modelManager().modelDir()];
}

function attachHelper(proc: ChildProcessWithoutNullStreams, send: (event: DictationUiEvent) => void) {
  proc.stdin.on("error", () => undefined);
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk: string) => {
    if (child !== proc) return;
    stdout += chunk;
    const lines = stdout.split("\n");
    stdout = lines.pop() ?? "";
    for (const line of lines) {
      const event = parseDictationLine(line);
      if (!event || child !== proc) continue;
      if (event.type === "fallback" || (event.type === "error" && sessionEngine === "parakeet" && !sessionReady)) {
        fallbackToApple(send);
        continue;
      }
      if (event.type === "result") {
        const next = foldDictation(fold, event.text, event.final);
        fold = next.state;
        send({ type: "update", text: next.text, stable: next.state.stable });
        continue;
      }
      if (event.type === "ready") sessionReady = true;
      send(event);
    }
  });
  proc.stderr.on("data", () => undefined);
  proc.on("error", () => {
    if (child !== proc) return;
    if (sessionEngine === "parakeet" && !sessionReady) {
      fallbackToApple(send);
      return;
    }
    allowMicrophone = false;
    child = null;
    send({ type: "error", message: MISSING });
    send({ type: "end" });
  });
  proc.on("close", (code, signal) => {
    clearKillTimer();
    if (child !== proc) return;
    if (sessionEngine === "parakeet" && !sessionReady && !closing) {
      fallbackToApple(send);
      return;
    }
    const unexpected = !closing && (Boolean(signal) || (code != null && code !== 0));
    allowMicrophone = false;
    child = null;
    if (unexpected) send({ type: "error", message: "Dictation stopped unexpectedly." });
    send({ type: "end" });
  });
}

function spawnEngine(engine: DictationEngineName, send: (event: DictationUiEvent) => void): boolean {
  const bin = helperPath();
  if (!fs.existsSync(bin)) return false;
  fold = { stable: "" };
  stdout = "";
  sessionEngine = engine;
  sessionReady = false;
  const proc = spawn(bin, helperArgs(engine), { stdio: ["pipe", "pipe", "pipe"] });
  child = proc;
  attachHelper(proc, send);
  return true;
}

function fallbackToApple(send: (event: DictationUiEvent) => void) {
  parakeetStartFailed = true;
  const current = child;
  child = null;
  sessionReady = false;
  if (current) {
    try {
      current.kill("SIGKILL");
    } catch {
      /* already gone */
    }
  }
  if (closing) return;
  send({ type: "phase", message: "Using Apple Speech…" });
  if (!spawnEngine("apple", send)) {
    allowMicrophone = false;
    send({ type: "error", message: MISSING });
    send({ type: "end" });
  }
}

export async function dictationStatus(): Promise<DictationStatus> {
  if (process.platform !== "darwin") return { available: false, help: "Dictation runs on macOS." };
  const bin = helperPath();
  if (!fs.existsSync(bin)) return { available: false, help: MISSING };
  const model = await dictationModelStatus();
  const apple = await appleSpeechStatus(bin);
  if (apple.available) return apple;
  if (model.state === "ready") {
    return { available: true, help: "Dictation stays on this Mac." };
  }
  return apple;
}

function appleSpeechStatus(bin: string): Promise<DictationStatus> {
  return new Promise((resolve) => {
    const proc = spawn(bin, ["--status"], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
      resolve({ available: false, help: "Dictation status timed out." });
    }, 8000);
    proc.stdout.on("data", (chunk) => {
      out += String(chunk);
    });
    proc.on("error", () => {
      clearTimeout(timer);
      resolve({ available: false, help: MISSING });
    });
    proc.on("close", () => {
      clearTimeout(timer);
      const line = out
        .split("\n")
        .map((item) => item.trim())
        .filter(Boolean)
        .at(-1);
      if (!line) {
        resolve({ available: false, help: MISSING });
        return;
      }
      try {
        const parsed = JSON.parse(line) as Partial<DictationStatus>;
        if (typeof parsed.available === "boolean" && typeof parsed.help === "string") {
          resolve({ available: parsed.available, help: parsed.help });
          return;
        }
      } catch {
        /* fall through */
      }
      resolve({ available: false, help: "Dictation status was not readable." });
    });
  });
}

export async function startDictation(
  preference: "enhanced" | "apple",
  send: (event: DictationUiEvent) => void,
): Promise<DictationStart> {
  stopDictation();
  if (process.platform !== "darwin") return { ok: false, help: "Dictation runs on macOS." };
  const bin = helperPath();
  if (!fs.existsSync(bin)) return { ok: false, help: MISSING };
  const mic = await microphoneAllowed();
  if (!mic.ok) return mic;

  allowMicrophone = true;
  closing = false;
  parakeetStartFailed = false;

  const manager = modelManager();
  const model = await manager.refresh();
  const choice = selectDictationEngine({ preference, modelState: model.state, parakeetStartFailed });
  if (preference === "enhanced" && choice.engine === "apple") maybeStartBackgroundDownload();
  if (model.state === "downloading" || model.state === "verifying") {
    send({ type: "phase", message: parakeetDownloadLabel(model.percent) });
  }

  if (!spawnEngine(choice.engine, send)) {
    allowMicrophone = false;
    return { ok: false, help: MISSING };
  }
  return { ok: true };
}
