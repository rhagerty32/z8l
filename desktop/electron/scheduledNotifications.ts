import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { helperBinary } from "./config.js";
import { deliverConversationOpen } from "./notifications.js";

export type SnoozeNotificationPayload = {
  conversationID: string;
  fireAt: string;
  title: string;
  subtitle?: string;
  body: string;
};

export type SnoozeScheduleResult = {
  ok: boolean;
  reason?: "unsupported" | "invalid" | "unavailable" | "failed";
  detail?: string;
};

type KoffiLib = {
  func: (definition: string) => KoffiFn;
};

type KoffiFn = ((...args: unknown[]) => unknown) & {
  async: (...args: [...unknown[], (err: Error | undefined, result: unknown) => void]) => void;
};

const ID_BUF = 512;
const recentAgeSeconds = 90;
let lib: ReturnType<typeof loadLibrary> | null | undefined;
let activationWatch: ReturnType<typeof setInterval> | null = null;
let activationFile = "";
let recorderWatch: ReturnType<typeof setInterval> | null = null;
/** A click older than this (say, from before a crash) is dropped instead of opening a thread out of nowhere. */
const ACTIVATION_MAX_AGE_MS = 2 * 60 * 1000;

function log(message: string, extra?: Record<string, unknown>) {
  if (extra) console.log(`[z8l:snooze-notify] ${message}`, extra);
  else console.log(`[z8l:snooze-notify] ${message}`);
}

function nativePath() {
  return helperBinary("libz8l_snooze_notify.dylib");
}

function bind(loaded: KoffiLib, definition: string): KoffiFn | undefined {
  try {
    return loaded.func(definition);
  } catch {
    log("missing helper symbol", { definition });
    return undefined;
  }
}

function loadLibrary() {
  if (process.platform !== "darwin") return null;
  const file = nativePath();
  if (!fs.existsSync(file)) {
    log("missing helper", { file });
    return null;
  }
  try {
    const require = createRequire(import.meta.url);
    const koffi = require("koffi") as { load: (file: string) => KoffiLib };
    const loaded = koffi.load(file);
    return {
      setPath: loaded.func("int z8l_set_activation_path(const char *path)"),
      install: loaded.func("int z8l_install_delegate()"),
      schedule: loaded.func(
        "int z8l_schedule_snooze(const char *id, const char *title, const char *subtitle, const char *body, double fireAt)",
      ),
      cancel: loaded.func("int z8l_cancel_snooze(const char *id)"),
      cancelAll: loaded.func("int z8l_cancel_all_snoozes()"),
      cancelMail: bind(loaded, "int z8l_cancel_mail(const char *ids)"),
      cancelAllMail: bind(loaded, "int z8l_cancel_all_mail()"),
      writeDelivered: bind(loaded, "int z8l_write_delivered_mail(const char *path)"),
      take: loaded.func("int z8l_take_activation(char *out, int length)"),
      recent: loaded.func("int z8l_recent_delivered(double maxAge, char *out, int length)"),
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    log("failed to load helper", { detail });
    return null;
  }
}

function native() {
  if (lib === undefined) lib = loadLibrary();
  return lib;
}

function callAsync(fn: KoffiFn | undefined, ...args: unknown[]): Promise<number> {
  if (!fn) return Promise.resolve(-1);
  return new Promise((resolve, reject) => {
    fn.async(...args, (err: Error | undefined, result: unknown) => {
      if (err) reject(err);
      else resolve(typeof result === "number" ? result : -1);
    });
  });
}

function readCString(fn: KoffiFn | undefined, ...args: unknown[]): Promise<string | null> {
  if (!fn) return Promise.resolve(null);
  const buf = Buffer.alloc(ID_BUF);
  return new Promise((resolve, reject) => {
    fn.async(...args, buf, ID_BUF, (err: Error | undefined, result: unknown) => {
      if (err) {
        reject(err);
        return;
      }
      const n = typeof result === "number" ? result : 0;
      if (n <= 0) {
        resolve(null);
        return;
      }
      resolve(buf.toString("utf8", 0, n));
    });
  });
}

/**
 * Install the Swift delegate that records every banner click (Electron's, Apple push, and
 * snooze) to `activationPath`, and check for clicks once a second. `onTick` runs on the same
 * timer, so main can pick up the quit-time watcher's clicks too.
 */
export function primeScheduledNotifications(activationPath: string, onTick?: () => void) {
  const api = native();
  if (!api) return;
  activationFile = activationPath;
  try {
    api.setPath(activationPath);
    api.install();
    if (!activationWatch) {
      activationWatch = setInterval(() => {
        try {
          api.install();
        } catch {
          /* Electron may replace the notification delegate; the next tick tries again. */
        }
        void followSnoozeNotificationClick();
        onTick?.();
      }, 1000);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    log("prime failed", { detail });
  }
}

/** Shared by the app and the quit-time watcher, so a click either process receives lands in one file. */
export function notificationActivationPath(): string {
  return path.join(app.getPath("userData"), "snooze-activation");
}

/**
 * Write every banner click down without acting on it. Two callers:
 * - the app, at will-finish-launching, so a click that launched z8l is not lost before
 *   `ready` (macOS hands that response to whatever delegate exists by then);
 * - the quit-time watcher, which shares z8l's bundle id, so macOS may hand it a click meant
 *   for the app. The app reads the file.
 */
export function installClickRecorder(activationPath: string) {
  const api = native();
  if (!api) return;
  try {
    api.setPath(activationPath);
    api.install();
    if (!recorderWatch) {
      recorderWatch = setInterval(() => {
        try {
          api.install();
        } catch {
          /* retried next tick */
        }
      }, 1000);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    log("recorder failed", { detail });
  }
}

/** A click is written down and not yet taken by the app. */
export function activationWaiting(activationPath: string, maxAgeMs: number, now = Date.now()): boolean {
  try {
    const stat = fs.statSync(activationPath);
    return now - stat.mtimeMs <= maxAgeMs;
  } catch {
    return false;
  }
}

export async function scheduleSnoozeNotification(
  payload: SnoozeNotificationPayload,
): Promise<SnoozeScheduleResult> {
  const api = native();
  if (!api) {
    return { ok: false, reason: "unavailable", detail: "Scheduled reminders need the macOS helper." };
  }
  const conversationID = String(payload.conversationID ?? "").trim();
  const title = String(payload.title ?? "").trim();
  const subtitle = String(payload.subtitle ?? "").trim();
  const body = String(payload.body ?? "").trim();
  const fireAt = Date.parse(payload.fireAt);
  if (!conversationID || !Number.isFinite(fireAt) || fireAt <= Date.now()) {
    return { ok: false, reason: "invalid", detail: "Reminder is missing a conversation or time." };
  }
  try {
    const code = await callAsync(api.schedule, conversationID, title, subtitle, body, fireAt / 1000);
    if (code !== 0) return { ok: false, reason: "failed", detail: "Could not schedule the reminder." };
    log("scheduled", { conversationID, fireAt: payload.fireAt });
    return { ok: true };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: "failed", detail };
  }
}

export async function cancelSnoozeNotification(conversationID: string): Promise<SnoozeScheduleResult> {
  const api = native();
  if (!api) return { ok: false, reason: "unavailable" };
  const id = String(conversationID ?? "").trim();
  if (!id) return { ok: false, reason: "invalid" };
  try {
    await callAsync(api.cancel, id);
    return { ok: true };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: "failed", detail };
  }
}

export async function cancelAllSnoozeNotifications(): Promise<SnoozeScheduleResult> {
  const api = native();
  if (!api) return { ok: false, reason: "unavailable" };
  try {
    await callAsync(api.cancelAll);
    return { ok: true };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: "failed", detail };
  }
}

/** Remove delivered mail banners for these conversation or Gmail thread ids. */
export async function cancelMailNotifications(conversationIDs: readonly string[]): Promise<SnoozeScheduleResult> {
  const api = native();
  if (!api?.cancelMail) return { ok: false, reason: "unavailable" };
  const ids = [...new Set(conversationIDs.map((id) => id.trim()).filter((id) => id.length > 0 && !id.includes("\n")))];
  if (ids.length === 0) return { ok: true };
  try {
    await callAsync(api.cancelMail, ids.join("\n"));
    log("cleared mail banners", { count: ids.length });
    return { ok: true };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: "failed", detail };
  }
}

/** Remove every delivered banner except a snooze reminder. */
export async function cancelAllMailNotifications(): Promise<SnoozeScheduleResult> {
  const api = native();
  if (!api?.cancelAllMail) return { ok: false, reason: "unavailable" };
  try {
    await callAsync(api.cancelAllMail);
    log("cleared every mail banner");
    return { ok: true };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: "failed", detail };
  }
}

/** Ids of delivered mail banners. Snooze reminders are left out. Empty when the helper is missing. */
export async function deliveredMailNotificationIDs(): Promise<string[]> {
  const api = native();
  if (!api?.writeDelivered) return [];
  const file = path.join(app.getPath("userData"), "delivered-mail-ids");
  try {
    const code = await callAsync(api.writeDelivered, file);
    if (code !== 0) return [];
    const text = fs.readFileSync(file, "utf8");
    return [...new Set(text.split("\n").map((line) => line.trim()).filter(Boolean))];
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    log("delivered list failed", { detail });
    return [];
  }
}

async function takeActivation(): Promise<string | null> {
  const api = native();
  if (!api) return null;
  try {
    return await readCString(api.take);
  } catch {
    return null;
  }
}

async function recentDelivered(): Promise<string | null> {
  const api = native();
  if (!api) return null;
  try {
    return await readCString(api.recent, recentAgeSeconds);
  } catch {
    return null;
  }
}

export async function followSnoozeNotificationClick(opts?: { includeDelivered?: boolean }) {
  if (activationFile && fs.existsSync(activationFile) && !activationWaiting(activationFile, ACTIVATION_MAX_AGE_MS)) {
    try {
      fs.unlinkSync(activationFile);
    } catch {
      /* already taken */
    }
  }
  const id = (await takeActivation()) ?? (opts?.includeDelivered ? await recentDelivered() : null);
  if (!id) return;
  log("open", { conversationID: id });
  deliverConversationOpen(id, "activation-file");
}
