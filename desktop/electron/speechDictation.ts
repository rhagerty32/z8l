import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import { systemPreferences, type Session } from "electron";
import { helperBinary } from "./config.js";
import {
  encodeEndFrame,
  encodePcmFrame,
  foldDictation,
  parseDictationLine,
  type DictationFold,
} from "./speechProtocol.js";

export type DictationStatus = { available: boolean; help: string };

export type DictationUiEvent =
  | { type: "ready" }
  | { type: "phase"; message: string }
  | { type: "update"; text: string; stable: string }
  | { type: "error"; message: string }
  | { type: "end" };

export type DictationStart = { ok: true } | { ok: false; help: string };

const MISSING =
  "On-device dictation is not built. Run npm run build:speech. This needs Xcode on this Mac.";

let child: ChildProcessWithoutNullStreams | null = null;
let fold: DictationFold = { stable: "" };
let allowMicrophone = false;
let killTimer: ReturnType<typeof setTimeout> | null = null;
let stdout = "";
let closing = false;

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

function helperPath(): string {
  return helperBinary("z8l-speech");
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
  if (status === "granted") return { ok: true };
  if (status === "denied" || status === "restricted") {
    return {
      ok: false,
      help: "The microphone is off for z8l. Turn it on in System Settings, Privacy & Security, Microphone.",
    };
  }
  const granted = await systemPreferences.askForMediaAccess("microphone");
  if (!granted) return { ok: false, help: "z8l needs the microphone to dictate." };
  return { ok: true };
}

export async function dictationStatus(): Promise<DictationStatus> {
  if (process.platform !== "darwin") return { available: false, help: "Dictation runs on macOS." };
  const bin = helperPath();
  if (!fs.existsSync(bin)) return { available: false, help: MISSING };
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

export async function startDictation(send: (event: DictationUiEvent) => void): Promise<DictationStart> {
  stopDictation();
  if (process.platform !== "darwin") return { ok: false, help: "Dictation runs on macOS." };
  const bin = helperPath();
  if (!fs.existsSync(bin)) return { ok: false, help: MISSING };
  const mic = await microphoneAllowed();
  if (!mic.ok) return mic;

  fold = { stable: "" };
  stdout = "";
  allowMicrophone = true;
  closing = false;
  const proc = spawn(bin, [], { stdio: ["pipe", "pipe", "pipe"] });
  child = proc;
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
      if (event.type === "result") {
        const next = foldDictation(fold, event.text, event.final);
        fold = next.state;
        send({ type: "update", text: next.text, stable: next.state.stable });
        continue;
      }
      send(event);
    }
  });
  proc.stderr.on("data", () => undefined);
  proc.on("error", () => {
    if (child !== proc) return;
    allowMicrophone = false;
    child = null;
    send({ type: "error", message: MISSING });
    send({ type: "end" });
  });
  proc.on("close", (code, signal) => {
    clearKillTimer();
    if (child !== proc) return;
    const unexpected = !closing && (Boolean(signal) || (code != null && code !== 0));
    allowMicrophone = false;
    child = null;
    if (unexpected) send({ type: "error", message: "Dictation stopped unexpectedly." });
    send({ type: "end" });
  });
  return { ok: true };
}
