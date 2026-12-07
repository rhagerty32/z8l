import { createRequire } from "node:module";
import fs from "node:fs";
import { helperBinary } from "./config.js";
import { conversationIDFromNotification } from "./notificationOpen.js";
import { deliverConversationOpen } from "./notifications.js";
import { tokenStore } from "./tokenStore.js";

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
let pendingOpenRaw: string | null = null;
let lib: ReturnType<typeof loadLibrary> | null | undefined;
let activationWatch: ReturnType<typeof setInterval> | null = null;

function log(message: string, extra?: Record<string, unknown>) {
  if (extra) console.log(`[z8l:snooze-notify] ${message}`, extra);
  else console.log(`[z8l:snooze-notify] ${message}`);
}

function nativePath() {
  return helperBinary("libz8l_snooze_notify.dylib");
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

export function primeScheduledNotifications(activationPath: string) {
  const api = native();
  if (!api) return;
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
      }, 1000);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    log("prime failed", { detail });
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

function openOrQueue(raw: string) {
  const text = raw.trim();
  if (!text) return;
  pendingOpenRaw = text;
  const id = conversationIDFromNotification(text, tokenStore.load()?.email);
  if (!id) return;
  if (deliverConversationOpen(id)) pendingOpenRaw = null;
}

export function flushPendingSnoozeOpen() {
  if (!pendingOpenRaw) return;
  openOrQueue(pendingOpenRaw);
}

export async function followSnoozeNotificationClick(opts?: { includeDelivered?: boolean }) {
  const id = (await takeActivation()) ?? (opts?.includeDelivered ? await recentDelivered() : null);
  if (!id) return;
  log("open", { conversationID: id });
  openOrQueue(id);
}
