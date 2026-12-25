import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { app, clipboard, Notification } from "electron";
import { otpCodeInNotice, otpCopiedBody } from "./otpNotice.js";
import { googleConfig } from "./config.js";
import { GmailAPIClient, GmailAPIError, GmailHistoryTooLargeError } from "./gmailApi.js";
import { writeFileAtomic } from "./atomicFile.js";
import {
  MAIL_WATCH_MAX_BANNERS,
  MAIL_WATCH_POLL_MS,
  MAIL_WATCH_TICK_MS,
  addedMessageIDs,
  appBundleFromExecutable,
  headerValue,
  mailWatchExpiryPlan,
  mailWatchHistoryExpired,
  newestBannerIDs,
  parseFrom,
  parseMailWatchPrefs,
  parseMailWatchState,
  remotePushCoversBanners,
  senderMuted,
  shouldSkipLabels,
  uiProcessIsRunning,
  type MailWatchPrefs,
  type MailWatchState,
} from "./mailWatch.js";
import { GoogleAuthError, validAccessToken } from "./oauth.js";
import { mailNotificationID } from "./notifications.js";
import { notificationThreadRef, NOTIFICATION_OPEN_MAX_AGE_MS } from "./notificationOpenRouter.js";
import { conversationIDFromPending, pendingOpenRecord } from "./pendingConversationOpen.js";
import { activationWaiting, installClickRecorder, notificationActivationPath } from "./scheduledNotifications.js";
import { userDataDir } from "./paths.js";
import { tokenStore } from "./tokenStore.js";

const live = new Set<Notification>();

function prefsFile(): string {
  return path.join(userDataDir(), "mailwatch.json");
}

function stateFile(): string {
  return path.join(userDataDir(), "mailwatch-state.json");
}

function pidFile(): string {
  return path.join(userDataDir(), "app.pid");
}

function remotePushStamp(): string | null {
  try {
    return fs.readFileSync(path.join(userDataDir(), "apns.on"), "utf8");
  } catch {
    return null;
  }
}

function pendingOpenFile(): string {
  return path.join(userDataDir(), "pending-open.json");
}

/** Remember a notification click so the next app launch opens that thread. */
export function writePendingConversationOpen(conversationID: string): void {
  const id = conversationID.trim();
  if (!id) return;
  fs.mkdirSync(userDataDir(), { recursive: true });
  fs.writeFileSync(pendingOpenFile(), JSON.stringify(pendingOpenRecord(id)), { mode: 0o600 });
}

/** Read and clear a notification click. Missing or stale notes return null. */
export function takePendingConversationOpen(now = Date.now()): string | null {
  const file = pendingOpenFile();
  let raw: unknown = null;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  try {
    fs.unlinkSync(file);
  } catch {
    /* already gone */
  }
  return conversationIDFromPending(raw, now);
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function readMailWatchPrefs(): MailWatchPrefs {
  return parseMailWatchPrefs(readJson(prefsFile()));
}

export function writeMailWatchPrefs(prefs: MailWatchPrefs): void {
  fs.mkdirSync(userDataDir(), { recursive: true });
  writeFileAtomic(prefsFile(), JSON.stringify(parseMailWatchPrefs(prefs)), 0o600);
}

function readState(): MailWatchState {
  return parseMailWatchState(readJson(stateFile()));
}

function writeState(state: MailWatchState): void {
  fs.mkdirSync(userDataDir(), { recursive: true });
  writeFileAtomic(stateFile(), JSON.stringify(state), 0o600);
}

export function writeAppPresence(): void {
  fs.mkdirSync(userDataDir(), { recursive: true });
  fs.writeFileSync(pidFile(), String(process.pid), { mode: 0o600 });
}

export function clearAppPresence(): void {
  try {
    if (fs.readFileSync(pidFile(), "utf8").trim() === String(process.pid)) fs.unlinkSync(pidFile());
  } catch {
    /* another process owns it, or it is already gone */
  }
}

function processCommand(pid: number): string | null {
  try {
    return execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  } catch {
    return null;
  }
}

export function uiAppIsRunning(): boolean {
  let text: string | null = null;
  try {
    text = fs.readFileSync(pidFile(), "utf8");
  } catch {
    return false;
  }
  const pid = Number(text.trim());
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  return uiProcessIsRunning(text, processCommand(pid), process.pid);
}

function log(message: string): void {
  console.log(`[z8l-mailwatch] ${message}`);
}

/**
 * `threadRef` is `thread:<account>:<gmail thread id>`. The app matches it to its own copy of
 * the thread instead of trusting a hash built here, and it is also the banner id, so the
 * Swift delegate can recover it from any click.
 */
function postBanner(title: string, subtitle: string, body: string, threadRef: string): void {
  const notification = new Notification({
    title,
    ...(subtitle ? { subtitle } : {}),
    body: body || "New message",
    silent: false,
    ...(threadRef ? { id: mailNotificationID(threadRef) } : {}),
  });
  live.add(notification);
  notification.on("click", () => {
    live.delete(notification);
    writePendingConversationOpen(threadRef);
    void openDesktopApp();
  });
  notification.on("close", () => live.delete(notification));
  notification.show();
  // Electron sets its delegate on the first banner; put the recorder back in front of it.
  installClickRecorder(notificationActivationPath());
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    const done = (open: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

let lastLaunchAt = 0;

/** Start the app when it is not running. The running app picks the click up within a second. */
async function openDesktopApp(): Promise<void> {
  if (uiAppIsRunning()) return;
  if (Date.now() - lastLaunchAt < 10_000) return;
  lastLaunchAt = Date.now();
  const bundle = app.isPackaged ? appBundleFromExecutable(process.execPath) : null;
  if (bundle) {
    // -n: this watcher is the same bundle, so a plain `open` would only activate it.
    spawn("open", ["-n", bundle], { detached: true, stdio: "ignore" }).unref();
    return;
  }
  const desktop = googleConfig.desktopRoot;
  const vite = await portOpen(5173);
  const child = vite
    ? spawn(process.execPath, [desktop], {
        cwd: desktop,
        detached: true,
        stdio: "ignore",
        env: { ...process.env, VITE_DEV_SERVER_URL: "http://localhost:5173" },
      })
    : spawn("npm", ["run", "dev"], { cwd: desktop, detached: true, stdio: "ignore", env: process.env });
  child.unref();
}

async function pollOnce(postBanners: boolean): Promise<void> {
  const prefs = readMailWatchPrefs();
  if (!prefs.enabled) return;
  const session = tokenStore.load();
  if (!session) return;
  let token: string;
  try {
    token = await validAccessToken();
  } catch (error) {
    const detail = error instanceof GoogleAuthError ? error.message : "token refresh failed";
    log(detail);
    return;
  }
  const client = new GmailAPIClient(token);
  const email = session.email.toLowerCase();
  const state = readState();
  const start = state.historyByEmail[email];
  if (!start) {
    const profile = await client.profile();
    if (profile.historyId) {
      state.historyByEmail[email] = profile.historyId;
      writeState(state);
      log("seeded history cursor");
    }
    return;
  }
  let delta: Awaited<ReturnType<GmailAPIClient["history"]>> | null = null;
  try {
    delta = await client.history(start);
  } catch (error) {
    if (error instanceof GmailHistoryTooLargeError || (error instanceof GmailAPIError && mailWatchHistoryExpired(error))) {
      await recoverExpiredHistory(client, email, prefs, state, postBanners);
      return;
    }
    throw error;
  }
  const posted = await postAddedNotices(client, newestBannerIDs(addedMessageIDs(delta.records), MAIL_WATCH_MAX_BANNERS * 4), email, prefs, postBanners);
  if (delta.historyId) {
    state.historyByEmail[email] = delta.historyId;
    writeState(state);
  }
  if (posted > 0) log(`posted ${posted}`);
}

async function recoverExpiredHistory(
  client: GmailAPIClient,
  email: string,
  prefs: MailWatchPrefs,
  state: MailWatchState,
  postBanners: boolean,
): Promise<void> {
  let catchUpListed = false;
  let messageIDs: string[] = [];
  try {
    const listed = await client.listMatchingMessages("in:inbox is:unread", MAIL_WATCH_MAX_BANNERS);
    messageIDs = listed.messageIDs;
    catchUpListed = true;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    log(`history expired; inbox catch-up failed: ${detail}`);
  }
  const plan = mailWatchExpiryPlan({ catchUpListed, postBanners });
  if (plan.postCatchUpBanners) {
    const posted = await postAddedNotices(client, messageIDs, email, prefs, true);
    if (posted > 0) log(`posted ${posted} after history expired`);
  } else if (catchUpListed) {
    // APNs is covering banners; still copy a sign-in code if one arrived in the gap.
    await postAddedNotices(client, messageIDs, email, prefs, false);
  }
  if (!plan.reseed) return;
  const profile = await client.profile();
  if (profile.historyId) {
    state.historyByEmail[email] = profile.historyId;
    writeState(state);
    log("reseeded history cursor after catch-up");
  }
}

async function postAddedNotices(
  client: GmailAPIClient,
  messageIDs: readonly string[],
  email: string,
  prefs: MailWatchPrefs,
  postBanners: boolean,
): Promise<number> {
  const mutedThreads = new Set(prefs.mutedThreadIDs);
  const banneredThreads = new Set<string>();
  let posted = 0;
  let copiedCode = false;
  for (const messageID of messageIDs) {
    if (posted >= MAIL_WATCH_MAX_BANNERS) break;
    let message: Awaited<ReturnType<GmailAPIClient["messageNotice"]>>;
    try {
      message = await client.messageNotice(messageID);
    } catch (error) {
      // One poison message must not block the cursor (and re-banner every
      // poll) forever. Skip it; the cursor still advances past the delta.
      if (!(error instanceof GmailAPIError && error.isNotFound)) {
        log(`notice fetch failed, skipping: ${error instanceof Error ? error.message : String(error)}`);
      }
      continue;
    }
    // One banner per thread: ids arrive newest first, so the first message
    // seen for a thread is its newest.
    if (message.threadId && banneredThreads.has(message.threadId)) continue;
    if (shouldSkipLabels(message.labelIds, prefs.skipLabelIds)) continue;
    const threadID = message.threadId ?? "";
    if (threadID && mutedThreads.has(threadID)) continue;
    const headers = message.payload?.headers;
    const from = parseFrom(headerValue(headers, "From"));
    if (!from.email || from.email.toLowerCase() === email) continue;
    if (senderMuted(from.email, prefs.mutedSenders)) continue;
    const subject = headerValue(headers, "Subject");
    const threadRef = threadID ? notificationThreadRef(email, threadID) : "";
    const snippet = (message.snippet ?? "").replace(/\s+/g, " ").trim();
    const code = otpCodeInNotice(subject, snippet);
    // Newest code wins the clipboard; older codes in the same burst do not
    // overwrite it.
    if (code && !copiedCode) {
      clipboard.writeText(code);
      copiedCode = true;
    }
    if (!postBanners) {
      if (code) log("copied a sign-in code");
      continue;
    }
    if (threadID) banneredThreads.add(threadID);
    postBanner(from.name || from.email, subject, code ? otpCopiedBody(code) : snippet, threadRef);
    posted += 1;
  }
  return posted;
}

export function startMailWatch(): void {
  if (process.platform === "darwin") app.dock?.hide();
  const activationPath = notificationActivationPath();
  installClickRecorder(activationPath);
  let polling = false;
  let lastPoll = 0;
  const tick = () => {
    // A click macOS handed to this process while the app is quit: start the app to open it.
    if (activationWaiting(activationPath, NOTIFICATION_OPEN_MAX_AGE_MS) && !uiAppIsRunning()) void openDesktopApp();
    if (polling) return;
    if (uiAppIsRunning()) return;
    const postBanners = !remotePushCoversBanners(remotePushStamp());
    if (lastPoll !== 0 && Date.now() - lastPoll < MAIL_WATCH_POLL_MS) return;
    polling = true;
    lastPoll = Date.now();
    void pollOnce(postBanners)
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        log(detail);
      })
      .finally(() => {
        polling = false;
      });
  };
  tick();
  setInterval(tick, MAIL_WATCH_TICK_MS);
  log("watching");
}
