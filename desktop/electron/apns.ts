import fs from "node:fs";
import { timedFetch } from "./fetchTimeout.js";
import path from "node:path";
import { clipboard, pushNotifications } from "electron";
import { isOtpCode } from "./otpNotice.js";
import { relayConfig } from "./config.js";
import { validAccessToken } from "./oauth.js";
import { parseMailWatchPrefs } from "./mailWatch.js";
import { userDataDir } from "./paths.js";
import { tokenStore } from "./tokenStore.js";

function hiddenSkipLabels(): string[] {
  try {
    const raw = fs.readFileSync(path.join(userDataDir(), "mailwatch.json"), "utf8");
    return parseMailWatchPrefs(JSON.parse(raw)).skipLabelIds;
  } catch {
    return [];
  }
}

/** More often than the relay's quiet window, so a focused window does not also get a remote banner. */
const CHECK_IN_MS = 45_000;

let deviceToken: string | null = null;
let historyID: () => string = () => "";
/** True only while a z8l window is the focused window. Background and quit both get a banner. */
let foreground = false;

export function apnsRegistered(): boolean {
  return deviceToken != null && relayConfig.get() != null;
}

/** A focused window checks in. Anything else is quiet, so the next message can banner immediately. */
export function setApnsPresence(focused: boolean): void {
  if (focused === foreground) return;
  foreground = focused;
  if (!deviceToken) return;
  void postToken(deviceToken, !focused).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[z8l:apns] presence failed: ${message}`);
  });
}

async function postToken(token: string, quiet: boolean): Promise<void> {
  const relay = relayConfig.get();
  if (!relay) return;
  const accessToken = await validAccessToken();
  const refreshToken = tokenStore.load()?.refreshToken ?? "";
  const response = await timedFetch(`${relay.functionsUrl}/apns-register`, {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, apikey: relay.anonKey, "content-type": "application/json" },
    body: JSON.stringify({
      token,
      ...(quiet ? { quiet: true } : {}),
      ...(refreshToken ? { refreshToken } : {}),
      ...(historyID() ? { historyId: historyID() } : {}),
      skipLabels: hiddenSkipLabels(),
    }),
  });
  if (!response.ok) throw new Error(`register failed (${response.status})`);
}

function markRemotePush(): void {
  try {
    fs.mkdirSync(userDataDir(), { recursive: true });
    fs.writeFileSync(path.join(userDataDir(), "apns.on"), "1", { mode: 0o600 });
  } catch {
    /* the quit-time watcher banners if this stamp cannot be written */
  }
}

/** Tell the relay this Mac has quit, so the next mailbox change can send a banner. */
export async function markApnsQuiet(): Promise<void> {
  if (!deviceToken) return;
  try {
    await postToken(deviceToken, true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[z8l:apns] quiet failed: ${message}`);
  }
}

/** Send the current hidden-category list with the next check-in. */
export function syncApnsCheckIn(): void {
  if (!deviceToken) return;
  void postToken(deviceToken, !foreground).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[z8l:apns] check-in failed: ${message}`);
  });
}

export function startApns(onActivity: () => void, syncedHistoryID: () => string = () => ""): void {
  if (process.platform !== "darwin") return;
  historyID = syncedHistoryID;
  pushNotifications.on("received-apns-notification", (_event, userInfo) => {
    const raw = userInfo.otp;
    const code = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : "";
    if (isOtpCode(code)) clipboard.writeText(code);
    onActivity();
  });
  let lastProblem = "";
  let announced = false;
  const checkIn = async () => {
    try {
      const token = await pushNotifications.registerForAPNSNotifications();
      deviceToken = token;
      const relay = relayConfig.get();
      if (!relay) {
        if (!announced) console.log("[z8l:apns] signed in with Apple, no relay configured");
        announced = true;
        return;
      }
      await postToken(token, !foreground);
      markRemotePush();
      if (!announced) console.log("[z8l:apns] registered");
      announced = true;
      lastProblem = "";
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== lastProblem) console.warn(`[z8l:apns] ${message}`);
      lastProblem = message;
    }
  };
  void checkIn();
  setInterval(() => void checkIn(), CHECK_IN_MS);
}
