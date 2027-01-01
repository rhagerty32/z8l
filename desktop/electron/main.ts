import { app, BrowserWindow, clipboard, crashReporter, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, powerMonitor, protocol, safeStorage, screen, session, shell, type NativeImage, type WebContents } from "electron";
import fs from "node:fs";
import { createStartupTimer } from "./startupMarks.js";
import os from "node:os";
import { AttachmentFileDragStore, decodeAttachmentDataURL } from "./attachmentFileDrag.js";
import { downloadPathAllowed, isSilentDownloadURL, resolveDownloadDir, uniqueSavePath } from "./downloadSave.js";
import { registerSpacesIpc } from "./spacesIpc.js";
import { registerSettingsSyncIpc, stopSettingsSync } from "./settingsSyncIpc.js";
import { registerParserFlagsIpc, resetParserFlags } from "./parserFlagsIpc.js";
import { fileDragIconFor, preloadFileDragIcons, rememberFileDragIcon } from "./fileDragIcon.js";
import { readClipboardFiles } from "./clipboardRead.js";
import { readDroppedFile } from "./droppedFile.js";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { preferHybridTlsKeyExchange } from "./tlsHybrid.js";
import { appIconPersists, applyDockIcon, applyDockIconAtLaunch, deviceIsDark, isAppIconStyle, loadAppIcon, setAppIconStyle } from "./appIcon.js";
import { appIconArg } from "./appIconChoice.js";
import { chromiumDataFolder, DEV_BUILD_ARG, isDevBuild } from "./devBuild.js";
import {
  appUpdateInfo,
  bindAppUpdater,
  checkAndDownloadUpdate,
  installDownloadedUpdate,
  probeForUpdate,
  prepareQuitWithStagedUpdate,
} from "./appUpdate.js";
import { closeShouldHide, markQuitting } from "./quitState.js";
import { googleConfig, posthogConfig, relayConfig } from "./config.js";
import { allowedSupportUrl, githubStarOffer, starRepository } from "./githubStar.js";
import { registerDriveIpc } from "./driveIpc.js";
import { realClock } from "./gmailQuota.js";
import { timedFetch } from "./fetchTimeout.js";
import { validAccessToken } from "./oauth.js";
import { attachEditorKeyBridge } from "./editorKeyBridge.js";
import { setTypingBinder } from "./typingBridge.js";
import { createTypingPresence } from "./typingPresence.js";
import { bindMailWake } from "./mailWake.js";

// Prefer TLS 1.3 X25519MLKEM768 for main-process HTTPS (Node/OpenSSL). Classical groups remain as peer fallbacks.
preferHybridTlsKeyExchange();

import { apnsRegistered, markApnsQuiet, setApnsPresence, startApns, syncApnsCheckIn } from "./apns.js";
import { isOtpCode } from "./otpNotice.js";
import {
  deliverConversationOpen,
  notificationAccess,
  primeNotificationCenter,
  requestNotificationPermission,
  setNotificationOpenHandler,
  dismissAllMailNotifications,
  dismissMailNotifications,
  dismissThreadNotification,
  closeReadMailNotifications,
  setMailNotificationClickHandler,
  showDesktopNotification,
  type DesktopNotificationPayload,
} from "./notifications.js";
import { handleMailNotificationClick, parseNotificationDismiss } from "./notificationTrack.js";
import { postNotificationDismiss } from "./notificationDismiss.js";
import {
  cancelAllMailNotifications,
  cancelAllSnoozeNotifications,
  cancelMailNotifications,
  cancelSnoozeNotification,
  deliveredMailNotificationIDs,
  followSnoozeNotificationClick,
  installClickRecorder,
  notificationActivationPath,
  primeScheduledNotifications,
  scheduleSnoozeNotification,
  type SnoozeNotificationPayload,
} from "./scheduledNotifications.js";
import { draftStatus, generateDraftReply, generateSummary } from "./appleIntelligence.js";
import {
  bindDictationModelBroadcast,
  cancelDictationModelDownload,
  dictationModelStatus,
  dictationStatus,
  downloadDictationModel,
  installDictationPermissions,
  removeDictationModel,
  prewarmDictation,
  startDictation,
  stopDictation,
  unloadWarmHelper,
  writeDictationPcm,
} from "./speechDictation.js";
import { getOrGenerateSummary, type SummaryRequest } from "./summaries.js";
import {
  hubspotConfigured,
  hubspotEmailHistory,
  hubspotEmailThread,
  hubspotFetchAttachment,
  hubspotOpenUrl,
  hubspotRecordDetail,
  hubspotRecordEmails,
  hubspotSearchEmails,
  logHubSpotEmail,
  searchHubSpot,
  suggestHubSpot,
  verifyHubSpotToken,
  type HubSpotLogPayload,
} from "./hubspotApi.js";
import {
  addGoHighLevelNote,
  addGoHighLevelTags,
  createGoHighLevelTask,
  applyGoHighLevelLocationId,
  disconnectGoHighLevel,
  enrollGoHighLevelWorkflow,
  gohighlevelEmailHistory,
  gohighlevelStatus,
  listGoHighLevelWorkflows,
  logGoHighLevelEmail,
  lookupGoHighLevelContacts,
  searchGoHighLevelContacts,
  upsertGoHighLevelContact,
  verifyAndSaveGoHighLevel,
  type GoHighLevelLogPayload,
  type GoHighLevelTaskInput,
  type GoHighLevelUpsertInput,
} from "./gohighlevelApi.js";
import { hubspotTokenStore } from "./hubspotToken.js";
import { loadPluginSecrets, migratePluginSecrets, savePluginSecret } from "./pluginSecrets.js";
import {
  disconnectSlack,
  listSlackConversations,
  sendEmailToSlack,
  slackStatus,
  type SlackSendPayload,
} from "./slackApi.js";
import { cancelSlackSignIn, signInWithSlack, slackOAuthConfigured } from "./slackOAuth.js";
import {
  attachLinearIssue,
  browseLinear,
  createLinearIssue,
  linearDraftUrl,
  updateLinearIssueTeam,
  type LinearAttachInput,
  type LinearCreateInput,
} from "./linearApi.js";
import { cancelLinearSignIn, linearOAuthConfigured, signInWithLinear } from "./linearOAuth.js";
import { linearStatus, linearTokenStore } from "./linearToken.js";
import { mailStore, prefsStore } from "./mailStore.js";
import { computeAdvancedStats, type AdvancedStats } from "./advancedStats.js";
import {
  measureCacheUsage,
  normalizeStoragePruneSettings,
  readStoragePruneReport,
  readStoragePruneSettings,
  writeStoragePruneSettings,
} from "./storagePrune.js";
import { NERD_EVENTS, recordInboxDay, recordNerdEvent, type NerdEvent } from "./nerdCounters.js";
import { AVATAR_SCHEME, avatarFileForRequest } from "./profilePhotoSync.js";
import { BLOB_SCHEME } from "./blobStore.js";
import { blobStore } from "./blobs.js";
import { IMAGE_CACHE_SCHEME, parseImageCacheRequest } from "./imageDiskCache.js";
import { imageDiskCache } from "./imageCache.js";
import { postJsonWebhook, type WebhookPostPayload } from "./webhook.js";
import { openMuseInbox, postMuseJob, type MusePostPayload } from "./museInbox.js";
import {
  allowedTickTickUrl,
  clearTickTickToken,
  createTickTickTask,
  listTickTickProjects,
  listTickTickTags,
  setTickTickToken,
  ticktickStatus,
  type TickTickCreateInput,
} from "./ticktickApi.js";
import { attachEditableContextMenu, enableSpellcheck } from "./spellcheck.js";
import { broadcastToWindows, sendToWebContents } from "./ipcSend.js";
import { syncWorker } from "./syncWorker.js";
import { gmailUsage } from "./gmailApi.js";
import { applyLargerSearchModel, applyLocalSearchEnabled, currentLocalSearchPref, startLocalSearch } from "./localSearchHost.js";
import { startTypingBench } from "./localSearchBench.js";
import { syncMailWatchAgent } from "./mailWatchInstall.js";
import {
  clearAppPresence,
  readMailWatchPrefs,
  startMailWatch,
  takePendingConversationOpen,
  writeAppPresence,
  writeMailWatchPrefs,
} from "./mailWatchMain.js";
import { NotificationOpenRouter } from "./notificationOpenRouter.js";
import { loadContactNotes, saveContactNotes, setContactNotesPath } from "./contactNotesStore.js";
import { loadContactOverrides, saveContactOverrides, setContactOverridesPath } from "./contactOverridesStore.js";
import {
  buildSettingsArchive,
  parseSettingsArchive,
  serializeSettingsArchive,
  settingsJsonFilename,
} from "./settingsArchive.js";
import { blobsDir, contactNotesPath, contactOverridesPath, deviceSyncIdentityPath, mailDbPath, prefsPath, userDataDir } from "./paths.js";
import { DeviceSyncService, identityFileIO } from "./deviceSync/service.js";
import { registerDeviceSyncIpc } from "./deviceSync/ipc.js";
import { createRemoteOpApplier } from "./deviceSync/applyOps.js";
import { installAppLog, installCrashHandlers } from "./appLog.js";
import {
  captureCrash,
  flushCrashQueue,
  setTelemetryEnabled,
  telemetryEnvironment,
  type CrashCaptureInput,
  type CrashReportingDeps,
} from "./crashReporting.js";
import { crashFingerprint } from "./crashScrub.js";
import { createPosthogBatcher, purgePosthogQueue, sanitizeAnalyticsEvent, type PosthogBatcher, type PosthogDeps } from "./posthog.js";
import { clearUsageCounters, countUsage, flushUsageStats, USAGE_PLUGINS, type UsageStatsDeps } from "./usageStats.js";
import {
  capturePlacement,
  filledWorkArea,
  launchFrame,
  readWindowPlacement,
  writeWindowPlacement,
  type DisplayBox,
} from "./windowPlacement.js";
import type { MailWatchPrefs } from "./mailWatch.js";
import { EMPTY_SHORTCUT_PREFS, groupMenuItems, sanitizeMenuItems, type MenuGroup } from "./shortcutPrefs.js";
import type { UnsubscribePayload } from "./unsubscribeRuntime.js";
import type { FetchAttachmentPayload, GmailDraftSave, ScheduleMailPayload, SendMailPayload, SendReactionPayload } from "./types.js";

const APP_NAME = "z8l";
app.setName(APP_NAME);
// Chromium's default HTTP cache grows to ~1.2GB on a real mailbox (remote
// images/fonts). It is pure cache — Gmail is the source of truth — so cap it
// well below the default. Must be set before the session starts.
app.commandLine.appendSwitch("disk-cache-size", String(512 * 1024 * 1024));
// One UI process per userData directory. Dev and installed builds share
// the hardcoded userData path, so two UI copies would share mail.sqlite,
// tokens, and both outboxes: duplicate queued sends and diff-baseline
// fights. The quit-time mail watcher is exempt (it must run alongside,
// and after, the UI), as is UI preview with its dummy data.
const singleInstanceExempt =
  process.argv.includes("--mailwatch") || process.env.Z8L_UI_PREVIEW === "1";
const gotSingleInstanceLock = singleInstanceExempt || app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else if (!singleInstanceExempt) {
  app.on("second-instance", () => showMainWindow());
}
app.setAboutPanelOptions({ applicationName: APP_NAME });
if (isDevBuild({ isPackaged: app.isPackaged, defaultApp: process.defaultApp })) {
  app.setPath("userData", path.join(app.getPath("appData"), chromiumDataFolder(true)));
}
if (process.platform === "win32") app.setAppUserModelId("app.z8l.desktop");
process.title = APP_NAME;
if (process.argv.includes("--mailwatch") && process.platform === "darwin") {
  app.setActivationPolicy("accessory");
}
// A banner click that launches z8l is answered to the notification delegate during launch.
// Install the recorder before launch finishes so that click is written down, then opened.
if (process.platform === "darwin" && !process.argv.includes("--mailwatch")) {
  app.once("will-finish-launching", () => installClickRecorder(notificationActivationPath()));
}
// Swap the Dock tile to the saved icon before `ready`, so the bundle icon
// doesn't sit there while startup work runs. The background helper has no tile.
if (!process.argv.includes("--mailwatch")) applyDockIconAtLaunch();

protocol.registerSchemesAsPrivileged([
  {
    scheme: AVATAR_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: true,
    },
  },
  {
    // Inline email images saved once on disk. CSP img-src names this scheme.
    scheme: BLOB_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
  {
    scheme: IMAGE_CACHE_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

const desktopRoot = googleConfig.desktopRoot;
const devUrl = process.env.VITE_DEV_SERVER_URL;

function chromeBackground() {
  return nativeTheme.shouldUseDarkColors ? "#09090A" : "#F4F2ED";
}

/** Match the window chrome to the saved appearance before the first paint. Default is dark. */
function applySavedTheme() {
  try {
    const value = prefsStore.loadUiSettingsRaw()["z8l-theme"];
    nativeTheme.themeSource = value === "light" || value === "system" || value === "dark" ? value : "dark";
  } catch {
    nativeTheme.themeSource = "dark";
  }
}

function showMainWindowWhenReady(win: BrowserWindow) {
  if (win.isDestroyed() || win.isVisible()) return;
  win.show();
}

function windowFrom(event: { sender: WebContents }) {
  return BrowserWindow.fromWebContents(event.sender);
}

function prefetchOptionsOf(value: unknown): { lane?: "visible" | "nudge"; enqueue?: boolean } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as { lane?: unknown; enqueue?: unknown };
  const lane = raw.lane === "visible" || raw.lane === "nudge" ? raw.lane : undefined;
  const enqueue = typeof raw.enqueue === "boolean" ? raw.enqueue : undefined;
  if (lane === undefined && enqueue === undefined) return undefined;
  return { lane, enqueue };
}

/** Portrait when the display under this window is taller than it is wide, including a rotated panel. */
function windowDisplayPortrait(win: BrowserWindow): boolean {
  const display = screen.getDisplayMatching(win.getBounds());
  const { width, height } = display.bounds;
  if (height > width) return true;
  return display.rotation === 90 || display.rotation === 270;
}

function attachDisplayWatch(win: BrowserWindow) {
  let last: boolean | null = null;
  const send = () => {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return;
    // Don't latch a value the renderer isn't ready to hear. did-finish-load sends again.
    if (win.webContents.isLoading()) return;
    const next = windowDisplayPortrait(win);
    if (next === last) return;
    last = next;
    sendToWebContents(win.webContents, "z8l:display-portrait", next);
  };
  const onMetrics = () => send();
  win.on("move", send);
  win.on("resize", send);
  screen.on("display-metrics-changed", onMetrics);
  win.on("closed", () => {
    screen.removeListener("display-metrics-changed", onMetrics);
  });
  win.webContents.on("did-finish-load", send);
}

const typing = createTypingPresence({
  config: () => relayConfig.get(),
  accessToken: (force) => validAccessToken(force),
  fetch: (url, init) => timedFetch(url, init),
  clock: realClock,
  onChange: (snapshot) => broadcastToWindows("z8l:typing", snapshot),
  log: (message) => console.log(`[z8l] ${message}`),
});
setTypingBinder(typing);

const typingSenders = new Set<number>();

function rememberTypingSender(sender: WebContents) {
  if (typingSenders.has(sender.id)) return;
  typingSenders.add(sender.id);
  sender.once("destroyed", () => {
    typingSenders.delete(sender.id);
    typing.forget(sender.id);
  });
}

function rendererWebPreferences() {
  return {
    preload: path.join(desktopRoot, "electron/preload.cjs"),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    // Settings draws the saved app icon choice on first paint from this.
    additionalArguments: [
      appIconArg(prefsStore.load().appIcon),
      ...(isDevBuild({ isPackaged: app.isPackaged, defaultApp: process.defaultApp }) ? [DEV_BUILD_ARG] : []),
    ],
    scrollBounce: true,
    spellcheck: true,
  };
}

/**
 * The red button and ⌘W with nothing open close the main window.
 * On macOS that hides the app and leaves the process running. Hiding only the
 * window would leave z8l active, so a later dock click would not emit `activate`.
 * ⌘Q still quits.
 */
function closeKeepsAppRunning(win: BrowserWindow) {
  win.on("close", (event) => {
    // quitState also says yes while "Restart to update" closes the windows. See quitState.ts.
    if (!closeShouldHide()) return;
    event.preventDefault();
    app.hide();
  });
}

/** A file dropped on the window must not replace the app with that file. */
function ignoreDroppedFileNavigation(win: BrowserWindow) {
  const appPage = pathToFileURL(path.join(desktopRoot, "dist/index.html")).href;
  win.webContents.on("will-navigate", (details) => {
    if (!details.url.startsWith("file:")) return;
    if (details.url.split("#")[0] === appPage.split("#")[0]) return;
    details.preventDefault();
  });
}

function loadRenderer(win: BrowserWindow, search?: Record<string, string>) {
  if (devUrl) {
    const url = new URL(devUrl);
    if (search) {
      for (const [key, value] of Object.entries(search)) url.searchParams.set(key, value);
    }
    void win.loadURL(url.href);
    return;
  }
  void win.loadFile(path.join(desktopRoot, "dist/index.html"), search ? { query: search } : undefined);
}

const rendererLoadRetries = new WeakMap<BrowserWindow, number>();

/** Reload the mailbox window after settings import, and recover if that load fails. */
function reloadRenderer(win: BrowserWindow) {
  if (win.isDestroyed()) return;
  rendererLoadRetries.set(win, 0);
  loadRenderer(win);
}

function reloadRendererAndWait(win: BrowserWindow): Promise<{ ok: true } | { ok: false; error: string }> {
  if (win.isDestroyed()) return Promise.resolve({ ok: false, error: "Could not reload." });
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: { ok: true } | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      win.webContents.removeListener("did-finish-load", onOk);
      resolve(result);
    };
    const onOk = () => {
      if (rendererLoadedApp(win)) finish({ ok: true });
    };
    const timer = setTimeout(() => {
      finish(rendererLoadedApp(win) ? { ok: true } : { ok: false, error: "Could not reload." });
    }, 8_000);
    win.webContents.on("did-finish-load", onOk);
    reloadRenderer(win);
  });
}

function retryRendererLoad(win: BrowserWindow) {
  if (win.isDestroyed()) return;
  const attempt = (rendererLoadRetries.get(win) ?? 0) + 1;
  if (attempt > 8) return;
  rendererLoadRetries.set(win, attempt);
  setTimeout(() => {
    if (!win.isDestroyed()) loadRenderer(win);
  }, Math.min(1_000, 150 * attempt));
}

function rendererLoadedApp(win: BrowserWindow): boolean {
  if (win.isDestroyed()) return false;
  const url = win.webContents.getURL();
  if (devUrl) return url.startsWith(devUrl);
  return url.startsWith("file:");
}

async function rendererReachable(): Promise<boolean> {
  if (!devUrl) return true;
  try {
    const res = await fetch(devUrl, { method: "GET" });
    return res.ok;
  } catch {
    return false;
  }
}

/** The mailbox window. Thread pop-outs are separate and never take banner opens. */
let mainWindow: BrowserWindow | null = null;

function liveMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

/** Bring z8l forward, including after the red button hid the app (closeKeepsAppRunning). */
function showMainWindow() {
  const win = liveMainWindow();
  if (!win) {
    if (app.isReady()) createWindow();
    return;
  }
  if (process.platform === "darwin") app.show();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (process.platform === "darwin") app.focus({ steal: true });
}

const notificationOpens = new NotificationOpenRouter({
  now: () => Date.now(),
  conversations: () => syncWorker.conversationRefs(),
  signedInAccount: () => syncWorker.signedInAccount(),
  ensureLoaded: (target) => {
    void syncWorker.loadThreadForOpen(target.gmailThreadID);
  },
  showMainWindow,
  sendOpen: (conversationID) => {
    const win = liveMainWindow();
    if (win) sendToWebContents(win.webContents, "z8l:open-conversation", conversationID);
  },
  log: (message, extra) => {
    if (extra) console.log(`[z8l:notify-open] ${message}`, extra);
    else console.log(`[z8l:notify-open] ${message}`);
  },
});

/** Banner clicks recorded by the Swift delegate or the quit-time watcher. Cheap; runs every second. */
function checkNotificationClicks() {
  void followSnoozeNotificationClick();
  const watched = takePendingConversationOpen();
  if (watched) deliverConversationOpen(watched, "mailwatch");
}

/** Logi Options+ sends the side buttons as swipe left and swipe right. */
function attachHistorySwipe(win: BrowserWindow) {
  if (process.platform !== "darwin") return;
  win.on("swipe", (_event, direction) => {
    const gesture = direction === "left" ? "back" : direction === "right" ? "forward" : "";
    if (!gesture) return;
    sendToWebContents(win.webContents, "z8l:history-gesture", gesture);
  });
}

function currentDisplays(): DisplayBox[] {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((display) => ({
    id: display.id,
    primary: display.id === primaryId,
    bounds: display.bounds,
    workArea: display.workArea,
  }));
}

/** Grow the welcome window to the usable screen. Stays a normal window, not fullscreen or zoom. */
function fillMainWindowToWorkArea() {
  const win = liveMainWindow();
  if (!win || win.isDestroyed() || win.isFullScreen()) return;
  if (win.isMaximized()) win.unmaximize();
  const display = screen.getDisplayMatching(win.getBounds());
  win.setBounds(filledWorkArea(display.workArea), true);
}

function saveMainWindowPlacement() {
  const win = liveMainWindow();
  if (!win) return;
  const displays = currentDisplays();
  // A minimized window reports a dock-sized frame. Match the display from the normal frame instead.
  const visible = win.isMinimized() ? win.getNormalBounds() : win.getBounds();
  const matched = screen.getDisplayMatching(visible);
  const display = displays.find((item) => item.id === matched.id) ?? {
    id: matched.id,
    primary: matched.id === screen.getPrimaryDisplay().id,
    bounds: matched.bounds,
    workArea: matched.workArea,
  };
  try {
    writeWindowPlacement(
      prefsPath(),
      capturePlacement({
        normal: win.getNormalBounds(),
        maximized: win.isMaximized(),
        fullscreen: win.isFullScreen(),
        display,
      }),
    );
  } catch (error) {
    console.log("[z8l] window placement save failed:", error instanceof Error ? error.message : error);
  }
}

/** Keep the last frame on disk. Quit and "Restart to update" read it on the next launch. */
function attachWindowPlacement(win: BrowserWindow) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      saveMainWindowPlacement();
    }, 400);
    timer.unref?.();
  };
  win.on("move", schedule);
  win.on("resize", schedule);
  win.on("maximize", schedule);
  win.on("unmaximize", schedule);
  win.on("enter-full-screen", schedule);
  win.on("leave-full-screen", schedule);
  win.on("close", () => {
    if (timer) clearTimeout(timer);
    timer = null;
    saveMainWindowPlacement();
  });
}

const mailWatchProcess = process.argv.includes("--mailwatch");

// --- Opt-in telemetry: crash reports + usage statistics (both off by default) ---
// Settings › General toggles publish here; state + queue live under
// <userData>/crash-reports/, counters in <userData>/usage-stats.json.
let crashLogFile: string | null = null;

function telemetryOsVersion(): string {
  const getSystemVersion = (process as { getSystemVersion?: () => string }).getSystemVersion;
  try {
    return getSystemVersion?.() ?? os.release();
  } catch {
    return os.release();
  }
}

function crashDeps(): CrashReportingDeps {
  return {
    dir: path.join(userDataDir(), "crash-reports"),
    config: () => relayConfig.get(),
    appVersion: app.getVersion(),
    osVersion: telemetryOsVersion(),
    arch: process.arch,
    platform: "macos",
    environment: telemetryEnvironment(app.isPackaged),
    homeDir: os.homedir(),
    logFile: crashLogFile,
  };
}

function usageDeps(): UsageStatsDeps {
  return {
    dir: userDataDir(),
    telemetryDir: path.join(userDataDir(), "crash-reports"),
    config: () => relayConfig.get(),
    appVersion: app.getVersion(),
    osVersion: telemetryOsVersion(),
    platform: "macos",
    environment: telemetryEnvironment(app.isPackaged),
  };
}

function posthogDeps(): PosthogDeps {
  return {
    config: () => posthogConfig.get(),
    telemetryDir: path.join(userDataDir(), "crash-reports"),
    appVersion: app.getVersion(),
    osVersion: telemetryOsVersion(),
    environment: telemetryEnvironment(app.isPackaged),
  };
}

/**
 * PostHog analytics seam: one batcher (flush 10s / 20 events to /batch/),
 * allowlist sanitization in posthog.ts shared with renderer IPC. Consent +
 * config gated inside the batcher; inert when opted out.
 */
type AnalyticsProps = Record<string, string | number | boolean>;

let analyticsBatcher: PosthogBatcher | null = null;
let analyticsDisposed = false;

function captureAnalytics(event: string, props: AnalyticsProps = {}): void {
  if (analyticsDisposed || mailWatchProcess) return;
  analyticsBatcher ??= createPosthogBatcher(posthogDeps());
  analyticsBatcher.capture(event, props);
}

/** Flush queued events, capped so quitting never hangs on analytics. */
async function flushAnalytics(timeoutMs = 1_500): Promise<void> {
  analyticsDisposed = true;
  if (!analyticsBatcher) return;
  await Promise.race([
    analyticsBatcher.dispose().catch(() => false),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}


let sessionStartedAt: number | null = null;
let sessionEndedSent = false;

/** session_ended with the foreground session length. Once, at quit. */
function endAnalyticsSession(): void {
  if (sessionStartedAt == null || sessionEndedSent) return;
  sessionEndedSent = true;
  captureAnalytics("session_ended", {
    duration_s: Math.max(0, Math.round((Date.now() - sessionStartedAt) / 1000)),
  });
}

/** A native minidump is noted in the report, never uploaded. */
function nativeMinidumpNote(): { present: boolean; at: string | null } {
  try {
    const last = crashReporter.getLastCrashReport();
    if (!last) return { present: false, at: null };
    const at = last.date instanceof Date ? last.date : new Date(last.date);
    return { present: Date.now() - at.getTime() < 7 * 24 * 60 * 60 * 1000, at: at.toISOString() };
  } catch {
    return { present: false, at: null };
  }
}

const recentErrorFingerprints = new Map<string, number>();

/**
 * Usage "errors" counter, deduped so a crash loop counts once per 10 minutes.
 * Returns true only when this error was counted (not a deduped repeat).
 */
function noteErrorForUsage(input: CrashCaptureInput): boolean {
  if (mailWatchProcess) return false; // watcher shares userData; main app owns counters
  try {
    const error = input.error instanceof Error ? input.error : null;
    const fingerprint = crashFingerprint({
      errorType: input.errorType,
      errorName: input.errorName ?? error?.name ?? null,
      message: input.message ?? error?.message ?? null,
      stack: input.stack ?? error?.stack ?? null,
    });
    const now = Date.now();
    if (now - (recentErrorFingerprints.get(fingerprint) ?? 0) < 10 * 60_000) return false;
    recentErrorFingerprints.set(fingerprint, now);
    for (const [key, at] of recentErrorFingerprints) {
      if (now - at > 10 * 60_000) recentErrorFingerprints.delete(key);
    }
    countUsage(usageDeps(), "errors");
    return true;
  } catch {
    /* statistics must never break the app */
    return false;
  }
}

/** Capture one crash (scrubbed, queued, uploaded opportunistically). Never throws. */
function reportCrash(input: CrashCaptureInput): void {
  try {
    // Same fingerprint dedupe as the usage counter; error type only, no message.
    if (noteErrorForUsage(input)) captureAnalytics("error_occurred", { error_type: input.errorType });
    const payload = captureCrash(crashDeps(), {
      ...input,
      nativeMinidump: input.nativeMinidump ?? nativeMinidumpNote(),
    });
    if (payload) void flushCrashQueue(crashDeps());
  } catch {
    /* crash reporting is best-effort */
  }
}

/** Count a plugin action only after it succeeds. Unknown names are dropped in usageStats. */
async function countedPlugin<T>(plugin: string, run: () => Promise<T>): Promise<T> {
  const result = await run();
  const ok =
    result == null || typeof result !== "object" || !("ok" in result) || (result as { ok: unknown }).ok !== false;
  if (ok) {
    countUsage(usageDeps(), { plugin });
    // Same plugin allowlist as usageStats; unknown names never leave the app.
    if ((USAGE_PLUGINS as readonly string[]).includes(plugin)) {
      captureAnalytics("feature_used", { plugin });
    }
  }
  return result;
}

let advancedStatsCache: { email: string; at: number; stats: AdvancedStats } | null = null;
let telemetryStarted = false;

/**
 * Launch counting, queued-report + completed-day uploads, hourly retry, and
 * foreground session minutes. Everything here is gated inside crashReporting
 * / usageStats on the user's opt-in, so this is inert while both are off.
 */
function startTelemetry(): void {
  if (telemetryStarted) return;
  telemetryStarted = true;
  // Counts only — never senders, subjects, or bodies.
  syncWorker.onReceivedMail = (count) => {
    countUsage(usageDeps(), "emails_received", count);
    if (count > 0) captureAnalytics("email_received", { count: Math.floor(count) });
  };
  syncWorker.onEmailSent = () => {
    countUsage(usageDeps(), "emails_sent");
    captureAnalytics("email_sent", { count: 1 });
  };
  countUsage(usageDeps(), "launches");
  sessionStartedAt = Date.now();
  captureAnalytics("app_launched", { startup_ms: Math.round(process.uptime() * 1000) });
  captureAnalytics("session_started");
  const flushAll = () => {
    void flushCrashQueue(crashDeps());
    // Include today's partial batch so stats land within the hour, not
    // only at quit/midnight; subtract-on-ack prevents double counting.
    void flushUsageStats(usageDeps(), { includeToday: true });
  };
  const launchTimer = setTimeout(flushAll, 15_000);
  launchTimer.unref?.();
  const hourly = setInterval(flushAll, 60 * 60_000);
  hourly.unref?.();
  // Local inbox-zero snapshot: primary-inbox low point per day, counted
  // going forward in nerd-counters.json. Never uploaded.
  const snapshotInbox = () => {
    try {
      if (!syncWorker.signedInAccount()) return;
      const snap = mailStore.inboxSnapshot();
      recordInboxDay(userDataDir(), snap.inbox, snap.unread);
    } catch { /* local stats are best-effort */ }
  };
  const inboxTimer = setTimeout(snapshotInbox, 60_000);
  inboxTimer.unref?.();
  const inboxHourly = setInterval(snapshotInbox, 60 * 60_000);
  inboxHourly.unref?.();
  let focusedMinutes = 0;
  const minute = setInterval(() => {
    if (!BrowserWindow.getFocusedWindow()) return;
    countUsage(usageDeps(), "session_minutes");
    // Heartbeat every 5 focused minutes: long-lived desktop sessions stay
    // visible in DAU/session math instead of one launch event per day.
    focusedMinutes += 1;
    if (focusedMinutes % 5 === 0 && sessionStartedAt != null) {
      captureAnalytics("session_heartbeat", {
        duration_s: Math.max(0, Math.round((Date.now() - sessionStartedAt) / 1000)),
      });
    }
  }, 60_000);
  minute.unref?.();
}

/** Reload a window whose renderer died, capped so a crash loop cannot spin. */
const rendererReloads = new WeakMap<BrowserWindow, number[]>();
function reloadAfterRendererGone(win: BrowserWindow, details: { reason: string; exitCode?: number }) {
  const reason = details.reason;
  console.log(`[z8l] renderer gone (${reason}); reloading`);
  if (reason !== "clean-exit") {
    reportCrash({
      errorType: "render-process-gone",
      message: `Renderer process gone: ${reason}${details.exitCode != null ? ` (exit ${details.exitCode})` : ""}`,
      source: win === mainWindow ? "main window" : "thread window",
    });
  }
  notificationOpens.markRendererGone();
  if (win.isDestroyed()) return;
  const now = Date.now();
  const recent = (rendererReloads.get(win) ?? []).filter((at) => now - at < 60_000);
  if (recent.length >= 3) {
    console.log("[z8l] renderer crashed repeatedly; not reloading again");
    return;
  }
  recent.push(now);
  rendererReloads.set(win, recent);
  win.webContents.reload();
}

function createWindow() {
  const icon = loadAppIcon(prefsStore.load().appIcon);
  const frame = launchFrame(readWindowPlacement(prefsPath()), currentDisplays());
  const win = new BrowserWindow({
    width: frame.width,
    height: frame.height,
    ...(frame.x != null && frame.y != null ? { x: frame.x, y: frame.y } : {}),
    minWidth: 880,
    minHeight: 560,
    title: "z8l",
    show: false,
    titleBarStyle: "hidden",
    backgroundColor: chromeBackground(),
    ...(icon ? { icon } : {}),
    webPreferences: rendererWebPreferences(),
  });

  enableSpellcheck(win.webContents.session);
  attachEditableContextMenu(win);

  if (process.platform === "darwin") {
    win.setWindowButtonVisibility(false);
  }

  mainWindow = win;
  if (frame.fullscreen) win.setFullScreen(true);
  else if (frame.maximized) win.maximize();
  win.once("ready-to-show", () => {
    win.setBackgroundColor(chromeBackground());
    showMainWindowWhenReady(win);
  });
  // A load or reload drops the renderer's listeners. It says when it is listening again.
  // Only a main-frame document load counts; email iframes and in-page navigations do not.
  win.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) notificationOpens.markRendererGone();
  });
  win.webContents.on("render-process-gone", (_event, details) => reloadAfterRendererGone(win, details));
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
    notificationOpens.markRendererGone();
  });
  win.on("focus", () => {
    syncWorker.setWindowFocused(true);
    void syncWorker.poll("focus");
    checkNotificationClicks();
  });
  win.on("blur", () => {
    syncWorker.setWindowFocused(BrowserWindow.getFocusedWindow() != null);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
  ignoreDroppedFileNavigation(win);
  closeKeepsAppRunning(win);
  attachWindowPlacement(win);
  attachDisplayWatch(win);
  attachHistorySwipe(win);
  attachEditorKeyBridge(win);

  win.webContents.on("did-fail-load", (_event, code, _desc, _url, isMainFrame) => {
    if (!isMainFrame || win.isDestroyed() || code === -3) return;
    if (!win.isVisible()) win.show();
    retryRendererLoad(win);
  });
  win.webContents.on("did-finish-load", () => {
    if (rendererLoadedApp(win)) rendererLoadRetries.set(win, 0);
  });
  loadRenderer(win);
}

const threadWindows = new Map<string, BrowserWindow>();

function openThreadWindow(conversationID: string) {
  const existing = threadWindows.get(conversationID);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return;
  }
  const icon = loadAppIcon(prefsStore.load().appIcon);
  const parent = BrowserWindow.getFocusedWindow();
  const bounds = parent?.getBounds();
  const win = new BrowserWindow({
    width: 760,
    height: 860,
    minWidth: 480,
    minHeight: 420,
    ...(bounds ? { x: bounds.x + 36, y: bounds.y + 36 } : {}),
    title: "z8l",
    show: false,
    titleBarStyle: "hidden",
    backgroundColor: chromeBackground(),
    ...(icon ? { icon } : {}),
    webPreferences: rendererWebPreferences(),
  });
  threadWindows.set(conversationID, win);
  win.on("closed", () => {
    if (threadWindows.get(conversationID) === win) threadWindows.delete(conversationID);
  });
  enableSpellcheck(win.webContents.session);
  attachEditableContextMenu(win);
  if (process.platform === "darwin") win.setWindowButtonVisibility(false);
  win.once("ready-to-show", () => win.show());
  win.on("focus", () => {
    syncWorker.setWindowFocused(true);
    void syncWorker.poll("focus");
  });
  win.on("blur", () => {
    syncWorker.setWindowFocused(BrowserWindow.getFocusedWindow() != null);
  });
  win.webContents.on("render-process-gone", (_event, details) => reloadAfterRendererGone(win, details));
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
  ignoreDroppedFileNavigation(win);
  attachDisplayWatch(win);
  attachHistorySwipe(win);
  attachEditorKeyBridge(win);
  loadRenderer(win, { pop: conversationID });
}

let attachmentDragEpoch = 0;
let attachmentFiles: AttachmentFileDragStore | null = null;

function fileDragIconDir(): string {
  return path.join(app.getPath("temp"), "z8l-drag-icons");
}

const dragReleaseTimers = new Map<string, NodeJS.Timeout>();
let lastDraggedAttachment: string | null = null;

function attachmentFileStore(): AttachmentFileDragStore {
  if (!attachmentFiles) {
    const root = path.join(app.getPath("temp"), "z8l-drag");
    fs.mkdirSync(root, { recursive: true });
    attachmentFiles = new AttachmentFileDragStore(root);
    attachmentFiles.clear();
  }
  return attachmentFiles;
}

function releaseDraggedAttachment(id: string | null) {
  if (!id) return;
  const pending = dragReleaseTimers.get(id);
  if (pending) clearTimeout(pending);
  const timer = setTimeout(() => {
    dragReleaseTimers.delete(id);
    attachmentFiles?.discard(id);
  }, 10 * 60 * 1000);
  timer.unref();
  dragReleaseTimers.set(id, timer);
}

function dragCursorIcon(filename: string): NativeImage {
  return (
    fileDragIconFor(filename) ??
    nativeImage.createFromBuffer(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      ),
    )
  );
}

type AttachmentStageBody = {
  id: string;
  filename: string;
  dataURL?: string;
  gmailMessageID?: string;
  gmailAttachmentID?: string;
};

function attachmentStageBody(value: unknown): AttachmentStageBody | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id.trim()) return null;
  if (typeof record.filename !== "string") return null;
  const dataURL = typeof record.dataURL === "string" ? record.dataURL : undefined;
  if (dataURL && dataURL.length > 28_000_000) return null;
  return {
    id: record.id.slice(0, 200),
    filename: record.filename.slice(0, 300),
    dataURL,
    gmailMessageID: typeof record.gmailMessageID === "string" ? record.gmailMessageID : undefined,
    gmailAttachmentID: typeof record.gmailAttachmentID === "string" ? record.gmailAttachmentID : undefined,
  };
}

async function stageAttachmentFile(body: AttachmentStageBody): Promise<boolean> {
  const store = attachmentFileStore();
  if (store.has(body.id)) return true;
  let bytes = body.dataURL ? decodeAttachmentDataURL(body.dataURL) : null;
  if (!bytes && body.gmailMessageID && body.gmailAttachmentID) {
    const fetched = await syncWorker.fetchAttachment({
      gmailMessageID: body.gmailMessageID,
      gmailAttachmentID: body.gmailAttachmentID,
      filename: body.filename,
    });
    bytes = fetched ? decodeAttachmentDataURL(fetched.dataURL) : null;
  }
  if (!bytes) return false;
  const ok = store.stage(body.id, body.filename, bytes);
  if (ok) void rememberFileDragIcon(body.filename, fileDragIconDir());
  return ok;
}

function isSharedAttachmentDrag(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const file = (value as { file?: unknown }).file;
  if (!file || typeof file !== "object") return false;
  const record = file as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.filename !== "string") return false;
  if (record.kind !== "image" && record.kind !== "file") return false;
  if (typeof record.byteCount !== "number" || !Number.isFinite(record.byteCount)) return false;
  const dataURL = record.dataURL;
  if (dataURL !== undefined && (typeof dataURL !== "string" || dataURL.length > 1_600_000)) return false;
  return true;
}

let deviceSync: DeviceSyncService | null = null;
/** Peer ids from the last status; null until the first status seeds the baseline. */
let knownDeviceSyncPeers: Set<string> | null = null;

/** Mac side of phone sync: pairing, LAN snapshot, op-log. See electron/deviceSync/. */
function deviceSyncService(): DeviceSyncService {
  deviceSync ??= new DeviceSyncService({
    userDataDir: userDataDir(),
    snapshotPaths: {
      mailDbPath: mailDbPath(),
      blobsDir: blobsDir(),
      prefsPath: prefsPath(),
      contactNotesPath: contactNotesPath(),
      stagingParent: userDataDir(),
    },
    identityIO: identityFileIO(deviceSyncIdentityPath(), {
      encryptionAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text),
      decrypt: (raw) => safeStorage.decryptString(raw),
    }),
    accountEmail: () => syncWorker.signedInAccount(),
    applyRemoteOps: createRemoteOpApplier({
      mutations: {
        conversationIdForThread: (threadId) =>
          syncWorker.conversationRefs().find((ref) => ref.gmailThreadID === threadId)?.id ?? null,
        systemLabelId: (name) =>
          (syncWorker.bootstrap().gmailLabels ?? []).find(
            (label) => label.name.toLowerCase() === name.toLowerCase(),
          )?.id ?? null,
        archive: (id) => syncWorker.archive(id),
        unarchive: (id) => syncWorker.unarchive(id),
        trash: (id) => syncWorker.trash(id),
        untrash: (id) => syncWorker.untrash(id, undefined),
        markRead: (id) => syncWorker.markRead(id),
        markUnread: (id) => syncWorker.markUnread(id),
        setStarred: (id, starred) => syncWorker.setStarred(id, starred),
        setThreadUserLabels: (id, add, remove) => syncWorker.setThreadUserLabels(id, add, remove),
      },
      onRendererOps: (ops) => broadcastToWindows("z8l:device-sync-ops", ops),
    }),
    onStatus: (status) => {
      broadcastToWindows("z8l:device-sync-status", status);
      // A peer id that was not in the previous status means a phone just
      // paired (the first status only seeds the baseline, so phones paired
      // in earlier sessions do not re-fire). Peer count only, no names/ids.
      try {
        const ids = status.peers.map((peer) => peer.deviceId);
        const known = knownDeviceSyncPeers;
        if (known && ids.some((id) => !known.has(id))) {
          captureAnalytics("device_sync_paired", { peer_count: ids.length });
        }
        knownDeviceSyncPeers = new Set(ids);
      } catch {
        /* analytics must never break device sync */
      }
    },
  });
  return deviceSync;
}

function registerIpc() {
  registerDeviceSyncIpc(ipcMain, deviceSyncService());
  ipcMain.handle("z8l:bootstrap", () => syncWorker.bootstrap());
  ipcMain.handle("z8l:google-sign-in", () => syncWorker.signIn());
  ipcMain.handle("z8l:google-sign-out", () => {
    stopSettingsSync();
    resetParserFlags();
    return syncWorker.signOut();
  });
  ipcMain.handle("z8l:google-cancel", () => {
    syncWorker.cancelSignIn();
  });
  ipcMain.handle("z8l:resync", () => syncWorker.resync());
  ipcMain.handle("z8l:check-mail", () => syncWorker.checkMail());
  ipcMain.handle("z8l:network-online", () => {
    syncWorker.reconnectPush();
    return syncWorker.poll("online");
  });
  ipcMain.handle("z8l:gmail-usage", () => gmailUsage());
  ipcMain.handle("z8l:sync-part", (_event, part: unknown) => syncWorker.syncPart(part));
  ipcMain.handle("z8l:load-older", (_event, request: unknown) => syncWorker.loadOlder(request));
  ipcMain.handle("z8l:prefetch-older", (_event, request: unknown) => {
    syncWorker.prefetchOlder(request);
  });
  ipcMain.handle("z8l:search-mail", (_event, request: unknown) => syncWorker.searchMail(request));
  ipcMain.handle("z8l:local-search-enabled", () => currentLocalSearchPref());
  ipcMain.handle("z8l:set-local-search-enabled", (_event, on: unknown) => applyLocalSearchEnabled(on === true));
  ipcMain.handle("z8l:set-larger-search-model", (_event, on: unknown) => applyLargerSearchModel(on === true));
  ipcMain.handle("z8l:local-search-cache-threads", (_event, ids: unknown) =>
    syncWorker.cacheGmailThreads(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string").slice(0, 10) : []),
  );
  ipcMain.handle("z8l:search-files", (_event, request: unknown) => syncWorker.searchFiles(request));
  registerSpacesIpc(ipcMain, syncWorker);
  registerSettingsSyncIpc(ipcMain, () => deviceSyncService().status().deviceId);
  registerParserFlagsIpc(ipcMain);
  ipcMain.handle("z8l:message-rfc-id", (_event, conversationID: unknown, messageID: unknown) =>
    typeof conversationID === "string" && typeof messageID === "string"
      ? syncWorker.resolveMessageID(conversationID, messageID)
      : null,
  );
  ipcMain.handle("z8l:unsubscribe", (_event, payload: UnsubscribePayload) => syncWorker.unsubscribe(payload));
  ipcMain.handle("z8l:gmail-push-status", () => syncWorker.pushStatus());
  ipcMain.handle("z8l:push-health", () => syncWorker.pushHealth());
  ipcMain.handle("z8l:push-health-reconnect", () => {
    syncWorker.reconnectPushAndCheck();
    return syncWorker.pushHealth();
  });
  ipcMain.handle("z8l:pop-thread", (_event, id: unknown) => {
    if (typeof id !== "string") return;
    const conversationID = id.trim().slice(0, 400);
    if (!conversationID) return;
    openThreadWindow(conversationID);
  });
  ipcMain.on("z8l:attachment-drag", (_event, payload: unknown) => {
    if (!isSharedAttachmentDrag(payload)) return;
    attachmentDragEpoch += 1;
    broadcastToWindows("z8l:attachment-drag", payload);
  });
  ipcMain.handle("z8l:stage-attachment-file", (_event, payload: unknown) => {
    const body = attachmentStageBody(payload);
    if (!body) return false;
    return stageAttachmentFile(body);
  });
  ipcMain.on("z8l:start-attachment-file-drag", (event, payload: unknown) => {
    const body = attachmentStageBody(payload);
    if (!body) {
      event.returnValue = false;
      return;
    }
    try {
      const store = attachmentFileStore();
      if (body.dataURL) {
        const bytes = decodeAttachmentDataURL(body.dataURL);
        if (bytes) store.stage(body.id, body.filename, bytes);
      }
      const file = store.path(body.id);
      if (!file) {
        event.returnValue = false;
        return;
      }
      const pending = dragReleaseTimers.get(body.id);
      if (pending) clearTimeout(pending);
      lastDraggedAttachment = body.id;
      void rememberFileDragIcon(body.filename, fileDragIconDir());
      event.sender.startDrag({ file, icon: dragCursorIcon(body.filename) });
      event.returnValue = true;
    } catch {
      event.returnValue = false;
    }
  });
  ipcMain.on("z8l:attachment-drag-end", () => {
    releaseDraggedAttachment(lastDraggedAttachment);
    const epoch = attachmentDragEpoch;
    // Drop in the other window can land after dragend. Hold the payload until that drop has read it.
    setTimeout(() => {
      if (epoch !== attachmentDragEpoch) return;
      broadcastToWindows("z8l:attachment-drag-end");
    }, 80);
  });
  ipcMain.handle("z8l:hydrate-thread", (_event, id: string) => syncWorker.hydrateThread(id));
  ipcMain.handle("z8l:stats-facts", (_event, timeZone: unknown) =>
    mailStore.statsFacts(typeof timeZone === "string" ? timeZone : "UTC"),
  );
  ipcMain.handle("z8l:advanced-stats", (_event, accountEmail: unknown) => {
    const email = typeof accountEmail === "string" ? accountEmail : (syncWorker.signedInAccount() ?? "");
    // One daily inbox-zero snapshot per stats open, plus the hourly one.
    try {
      const snap = mailStore.inboxSnapshot();
      recordInboxDay(userDataDir(), snap.inbox, snap.unread);
    } catch { /* local stats are best-effort */ }
    const cached = advancedStatsCache;
    if (cached && cached.email === email && Date.now() - cached.at < 30_000) return cached.stats;
    const stats = computeAdvancedStats({ userDataDir: userDataDir(), accountEmail: email });
    advancedStatsCache = { email, at: Date.now(), stats };
    return stats;
  });
  ipcMain.handle("z8l:nerd-counter", (_event, event: unknown, value: unknown) => {
    // Allowlisted aggregate counters only; never uploaded. See nerdCounters.ts.
    if (typeof event === "string" && (NERD_EVENTS as readonly string[]).includes(event)) {
      recordNerdEvent(userDataDir(), event as NerdEvent, typeof value === "number" ? value : 1);
      advancedStatsCache = null;
    }
  });
  ipcMain.handle("z8l:mail-usage", () => mailStore.usage()); // threads, messages, and database bytes
  // Storage threshold (issue #138): device-local setting in prefs.json.
  // Saving with the toggle on runs a pass now; the background timer in
  // syncWorker keeps the cache under the threshold from there.
  ipcMain.handle("z8l:storage-prune-settings", () => ({
    settings: readStoragePruneSettings(prefsPath()),
    cacheBytes: measureCacheUsage(userDataDir()).totalBytes,
    report: readStoragePruneReport(userDataDir()),
  }));
  ipcMain.handle("z8l:storage-prune-save", async (_event, value: unknown) => {
    const settings = writeStoragePruneSettings(prefsPath(), normalizeStoragePruneSettings(value));
    advancedStatsCache = null;
    const report = settings.enabled ? await syncWorker.runStoragePrune() : readStoragePruneReport(userDataDir());
    return { settings, cacheBytes: measureCacheUsage(userDataDir()).totalBytes, report };
  });
  ipcMain.handle("z8l:prefetch-threads", (_event, ids: unknown, options: unknown) =>
    syncWorker.prefetchThreads(
      Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [],
      prefetchOptionsOf(options),
    ),
  );
  ipcMain.handle("z8l:fetch-attachment", (_event, payload: FetchAttachmentPayload) =>
    syncWorker.fetchAttachment(payload),
  );
  ipcMain.handle("z8l:attachment-hashes", (_event, ids: unknown) =>
    syncWorker.attachmentHashes(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []),
  );
  ipcMain.handle("z8l:hash-attachments", (_event, items: unknown) =>
    syncWorker.hashAttachments(Array.isArray(items) ? (items as FetchAttachmentPayload[]) : []),
  );
  ipcMain.handle("z8l:send-mail", (_event, payload: SendMailPayload) => syncWorker.sendMail(payload));
  ipcMain.handle("z8l:queue-send", (_event, payload: SendMailPayload, delayMs: number) =>
    syncWorker.queueSend(payload, typeof delayMs === "number" ? delayMs : 5000),
  );
  ipcMain.handle("z8l:cancel-queued-send", (_event, id: string) => syncWorker.cancelQueuedSend(id));
  ipcMain.handle("z8l:flush-queued-sends", () => syncWorker.flushQueuedSends());
  ipcMain.handle("z8l:list-queued-sends", () => syncWorker.listQueuedSends());
  ipcMain.handle("z8l:list-failed-sends", () => syncWorker.listFailedSends());
  ipcMain.handle("z8l:ack-failed-send", (_event, id: string) => syncWorker.ackFailedSend(id));
  ipcMain.handle("z8l:github-star-offer", () => githubStarOffer());
  ipcMain.handle("z8l:github-star", () => starRepository());
  ipcMain.handle("z8l:open-support-link", (_event, url: unknown) => {
    if (typeof url !== "string" || !allowedSupportUrl(url)) return false;
    return shell.openExternal(url).then(
      () => true,
      () => false,
    );
  });
  ipcMain.handle("z8l:upsert-gmail-draft", (_event, payload: GmailDraftSave) => syncWorker.upsertGmailDraft(payload));
  ipcMain.handle("z8l:delete-gmail-draft", (_event, intent: string | { draftId?: string; gmailMessageID?: string; reason?: string }) => syncWorker.deleteGmailDraft(intent));
  ipcMain.handle("z8l:lookup-gmail-draft", (_event, gmailMessageID: string) =>
    syncWorker.lookupGmailDraftId(gmailMessageID),
  );
  ipcMain.handle("z8l:send-reaction", (_event, payload: SendReactionPayload) => syncWorker.sendReaction(payload));
  ipcMain.handle("z8l:schedule-mail", (_event, payload: ScheduleMailPayload) =>
    syncWorker.scheduleMail(payload),
  );
  ipcMain.handle("z8l:cancel-scheduled-mail", (_event, payload: { scheduleId: string; draftId?: string; keepDraft?: boolean }) =>
    syncWorker.cancelScheduledMail(payload),
  );
  ipcMain.handle("z8l:send-review-preview", (_event, payload) => syncWorker.sendReviewPreview(payload));
  ipcMain.handle("z8l:patch-scheduled-mail", (_event, payload) => syncWorker.patchScheduledMail(payload));
  ipcMain.handle("z8l:get-scheduled-mail", (_event, scheduleId: string) => syncWorker.getScheduledMail(scheduleId));
  ipcMain.handle("z8l:update-scheduled-draft", (_event, payload) => syncWorker.updateScheduledDraft(payload));
  ipcMain.handle("z8l:archive", (_event, id: string) => syncWorker.archive(id));
  ipcMain.handle("z8l:unarchive", (_event, id: string) => syncWorker.unarchive(id));
  ipcMain.handle("z8l:trash", (_event, id: string) => syncWorker.trash(id));
  ipcMain.handle("z8l:untrash", (_event, id: string, restore: unknown) => syncWorker.untrash(id, restore));
  ipcMain.handle("z8l:mark-read", (_event, id: string) => syncWorker.markRead(id));
  ipcMain.handle("z8l:mark-query-read", (_event, query: unknown, labelIds: unknown) =>
    syncWorker.markQueryRead(query, labelIds),
  );
  ipcMain.handle("z8l:auto-read-filters", () => syncWorker.autoReadFilters());
  ipcMain.handle("z8l:set-auto-read", (_event, target: unknown, on: unknown) =>
    syncWorker.setAutoRead(target, on === true),
  );
  ipcMain.handle("z8l:list-filter-rules", () => syncWorker.listFilterRules());
  ipcMain.handle("z8l:create-filter-rule", (_event, draft: unknown) => syncWorker.createFilterRule(draft));
  ipcMain.handle("z8l:delete-filter-rule", (_event, id: unknown) => syncWorker.deleteFilterRule(id));
  ipcMain.handle("z8l:list-mail-filters", () => syncWorker.listMailFilters());
  ipcMain.handle("z8l:grant-gmail-settings", () => syncWorker.grantGmailSettings());
  ipcMain.handle("z8l:google-scopes", () => syncWorker.googleScopes());
  ipcMain.handle("z8l:count-mail-filter-matches", (_event, draft: unknown) => syncWorker.countMailFilterMatches(draft));
  ipcMain.handle("z8l:save-mail-filter", (_event, draft: unknown, editId: unknown, applyExisting: unknown) =>
    syncWorker.saveMailFilter(draft, editId, applyExisting),
  );
  ipcMain.handle("z8l:delete-mail-filter", (_event, id: unknown) => syncWorker.deleteMailFilter(id));
  ipcMain.handle("z8l:open-gmail-forwarding-settings", () =>
    shell.openExternal("https://mail.google.com/mail/u/0/#settings/fwdandpop").then(
      () => true,
      () => false,
    ),
  );
  ipcMain.handle("z8l:block-sender", (_event, email: unknown) => syncWorker.blockSender(email));
  ipcMain.handle("z8l:categorize-sender", (_event, email: unknown, tab: unknown) =>
    syncWorker.categorizeSender(email, tab),
  );
  ipcMain.handle("z8l:route-sender", (_event, email: unknown, route: unknown) =>
    syncWorker.routeSender(email, route),
  );
  ipcMain.handle("z8l:vacation-settings", () => syncWorker.vacationSettings());
  ipcMain.handle("z8l:update-vacation-settings", (_event, settings: unknown) =>
    syncWorker.updateVacationSettings(settings),
  );
  ipcMain.handle("z8l:send-as-identities", () => syncWorker.sendAsIdentities());
  ipcMain.handle("z8l:mark-unread", (_event, id: string) => syncWorker.markUnread(id));
  ipcMain.handle("z8l:pin", (_event, id: string, pinned: boolean) => syncWorker.pin(id, pinned));
  ipcMain.handle("z8l:set-starred", (_event, id: string, starred: boolean) => syncWorker.setStarred(id, starred === true));
  ipcMain.handle("z8l:set-inbox-category", (_event, id: string, tab: unknown) => syncWorker.setInboxCategory(id, tab));
  ipcMain.handle("z8l:set-important", (_event, id: string, important: boolean) =>
    syncWorker.setImportant(id, important === true),
  );
  ipcMain.handle("z8l:sync-thread-tag", (_event, id: string, tag: unknown, on: boolean) =>
    syncWorker.syncThreadTag(id, tag, on === true),
  );
  ipcMain.handle("z8l:export-thread", async (_event, payload: unknown) => {
    const body = (payload ?? {}) as { format?: unknown; filename?: unknown; eml?: unknown; html?: unknown };
    const format = body.format === "pdf" || body.format === "print" ? body.format : "eml";
    const filename = typeof body.filename === "string" && body.filename ? body.filename : "thread.eml";
    const html = typeof body.html === "string" ? body.html : "";
    if (format === "eml") {
      const picked = await dialog.showSaveDialog({ defaultPath: filename });
      if (picked.canceled || !picked.filePath) return null;
      fs.writeFileSync(picked.filePath, typeof body.eml === "string" ? body.eml : "", "utf8");
      return picked.filePath;
    }
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    try {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      if (format === "print") {
        await new Promise<void>((resolve) => win.webContents.print({}, () => resolve()));
        return null;
      }
      const picked = await dialog.showSaveDialog({ defaultPath: filename });
      if (picked.canceled || !picked.filePath) return null;
      const pdf = await win.webContents.printToPDF({ printBackground: true });
      fs.writeFileSync(picked.filePath, pdf);
      return picked.filePath;
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  });
  ipcMain.handle("z8l:delete-user-label", (_event, id: unknown) =>
    syncWorker.deleteUserLabel(typeof id === "string" ? id : ""),
  );
  ipcMain.handle("z8l:rename-user-label", (_event, id: unknown, name: unknown) =>
    syncWorker.renameUserLabel(typeof id === "string" ? id : "", typeof name === "string" ? name : ""),
  );
  ipcMain.handle("z8l:create-user-label", (_event, input: unknown) => syncWorker.createUserLabel(input));
  ipcMain.handle("z8l:set-user-label-color", (_event, id: unknown, color: unknown) =>
    syncWorker.setUserLabelColor(typeof id === "string" ? id : "", color ?? null),
  );
  ipcMain.handle("z8l:set-thread-user-labels", (_event, conversationID: unknown, add: unknown, remove: unknown) =>
    syncWorker.setThreadUserLabels(
      typeof conversationID === "string" ? conversationID : "",
      Array.isArray(add) ? add.filter((id): id is string => typeof id === "string") : [],
      Array.isArray(remove) ? remove.filter((id): id is string => typeof id === "string") : [],
    ),
  );
  ipcMain.handle("z8l:persist-fork", (_event, payload) => syncWorker.persistFork(payload));
  ipcMain.handle("z8l:persist-unfork", (_event, payload) => syncWorker.persistUnfork(payload));
  ipcMain.handle("z8l:rename-conversation", (_event, id: string, localTitle: string | null) =>
    syncWorker.renameConversation(id, localTitle),
  );
  ipcMain.handle("z8l:set-spam", (_event, id: string, spam: boolean) => syncWorker.setSpam(id, spam));
  ipcMain.handle("z8l:delete-message", (_event, conversationID: string, messageID: string) =>
    syncWorker.deleteMessage(conversationID, messageID),
  );
  ipcMain.handle("z8l:rename-person", (_event, email: string, name: string) =>
    syncWorker.renamePerson(email, name),
  );
  ipcMain.handle("z8l:lock-signature", (_event, payload: unknown) => {
    const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    return syncWorker.lockSignature(
      typeof body.email === "string" ? body.email : "",
      typeof body.signature === "string" ? body.signature : "",
      typeof body.conversationID === "string" ? body.conversationID : "",
      typeof body.messageID === "string" ? body.messageID : "",
    );
  });
  ipcMain.handle("z8l:contact-overrides:load", () => loadContactOverrides());
  ipcMain.handle("z8l:contact-overrides:save", (_event, overrides: unknown) => saveContactOverrides(overrides));
  ipcMain.handle("z8l:contact-notes:load", () => loadContactNotes());
  ipcMain.handle("z8l:contact-notes:save", (_event, notes: unknown) => saveContactNotes(notes));
  ipcMain.handle("z8l:contact-history", (_event, email: unknown) =>
    mailStore.contactHistory(typeof email === "string" ? email : ""),
  );
  ipcMain.handle("z8l:draft-status", () => draftStatus());
  ipcMain.handle("z8l:draft-reply", async (_event, prompt: string) => {
    const result = await generateDraftReply(prompt);
    recordNerdEvent(userDataDir(), "ai_draft_generated");
    return result;
  });
  ipcMain.handle("z8l:dictation-status", () => dictationStatus());
  ipcMain.handle("z8l:dictation-start", async (event, engine: unknown) => {
    const sender = event.sender;
    // Bring z8l forward so the native microphone prompt is not suppressed
    // behind another app.
    BrowserWindow.fromWebContents(sender)?.focus();
    app.focus({ steal: true });
    const result = await startDictation(engine === "apple" ? "apple" : "enhanced", (payload) => {
      if (!sender.isDestroyed()) sender.send("z8l:dictation", payload);
    });
    if (!result.ok && result.openMicrophoneSettings && process.platform === "darwin") {
      await shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
      );
    }
    return result;
  });
  ipcMain.handle("z8l:dictation-stop", () => {
    stopDictation();
  });
  ipcMain.handle("z8l:dictation-prewarm", (_event, engine: unknown) =>
    prewarmDictation(engine === "apple" ? "apple" : "enhanced"),
  );
  ipcMain.on("z8l:dictation-audio", (_event, payload: unknown) => writeDictationPcm(payload));
  ipcMain.handle("z8l:dictation-model-status", (_event, engine: unknown) => dictationModelStatus(engine === "apple" ? "apple" : "enhanced"));
  ipcMain.handle("z8l:dictation-model-download", () => downloadDictationModel());
  ipcMain.handle("z8l:dictation-model-cancel", () => cancelDictationModelDownload());
  ipcMain.handle("z8l:dictation-model-remove", () => removeDictationModel());
  bindDictationModelBroadcast((status) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("z8l:dictation-model", status);
    }
  });
  ipcMain.handle("z8l:summary", async (_event, payload: unknown) => {
    const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const request: SummaryRequest = {
      conversationID: typeof body.conversationID === "string" ? body.conversationID : "",
      messageID: typeof body.messageID === "string" && body.messageID ? body.messageID : undefined,
      cachedOnly: body.cachedOnly === true,
      force: body.force === true,
    };
    if (!request.conversationID) return { status: "empty" as const };
    const outcome = await getOrGenerateSummary(
      {
        store: mailStore.summaries(),
        loadThread: (conversationID) => {
          const conversation = mailStore.readConversation(conversationID);
          if (!conversation) return null;
          const messages = mailStore.readThread(conversationID);
          const emails = [
            ...conversation.participantEmails,
            ...messages.map((message) => message.from),
          ];
          const self = syncWorker.signedInAccount();
          return {
            subject: conversation.subject,
            messages,
            people: mailStore.readPeople(emails),
            selfEmails: new Set(self ? [self] : []),
          };
        },
        generate: generateSummary,
      },
      request,
    );
    if (outcome.status === "ok" && !outcome.cached) recordNerdEvent(userDataDir(), "ai_summary_generated");
    return outcome;
  });
  ipcMain.handle("z8l:hubspot-status", () => ({ configured: hubspotConfigured() }));
  ipcMain.handle("z8l:hubspot-set-token", async (_event, token: string) => {
    const trimmed = String(token ?? "").trim();
    if (!trimmed) {
      hubspotTokenStore.clear();
      return { configured: false };
    }
    await verifyHubSpotToken(trimmed);
    return { configured: true };
  });
  ipcMain.handle("z8l:hubspot-search", (_event, query: string) => searchHubSpot(String(query ?? "")));
  ipcMain.handle("z8l:hubspot-suggest", (_event, emails: string[]) =>
    suggestHubSpot(Array.isArray(emails) ? emails.map(String) : []),
  );
  ipcMain.handle("z8l:hubspot-email-history", (_event, email: string) =>
    hubspotEmailHistory(String(email ?? "")),
  );
  ipcMain.handle("z8l:hubspot-record-emails", (_event, kind: string, id: string) =>
    hubspotRecordEmails(kind === "company" || kind === "deal" ? kind : "contact", String(id ?? "")),
  );
  ipcMain.handle("z8l:hubspot-search-emails", (_event, query: string) =>
    hubspotSearchEmails(String(query ?? "")),
  );
  ipcMain.handle("z8l:hubspot-email-thread", (_event, emailId: string) =>
    hubspotEmailThread(String(emailId ?? "")),
  );
  ipcMain.handle("z8l:hubspot-record-detail", (_event, kind: string, id: string) =>
    hubspotRecordDetail(kind === "company" || kind === "deal" ? kind : "contact", String(id ?? "")),
  );
  ipcMain.handle("z8l:hubspot-fetch-attachment", (_event, fileId: string) =>
    hubspotFetchAttachment(String(fileId ?? "")),
  );
  ipcMain.handle(
    "z8l:hubspot-open-url",
    (_event, kind: string, id: string, override?: { portalId?: unknown; uiDomain?: unknown }) =>
      hubspotOpenUrl(
        kind === "company" || kind === "deal" || kind === "email" ? kind : "contact",
        String(id ?? ""),
        override && typeof override === "object" ? override : undefined,
      ),
  );
  ipcMain.handle("z8l:hubspot-log-email", (_event, payload: HubSpotLogPayload) => countedPlugin("hubspot", () => logHubSpotEmail(payload)));
  ipcMain.handle("z8l:gohighlevel-status", () => gohighlevelStatus());
  ipcMain.handle("z8l:gohighlevel-set-credentials", (_event, token: string, locationId: string) =>
    verifyAndSaveGoHighLevel(String(token ?? ""), String(locationId ?? "")),
  );
  ipcMain.handle("z8l:gohighlevel-apply-location", (_event, locationId: string) =>
    applyGoHighLevelLocationId(String(locationId ?? "")),
  );
  ipcMain.handle("z8l:gohighlevel-disconnect", () => disconnectGoHighLevel());
  ipcMain.handle("z8l:gohighlevel-search", (_event, query: string) => searchGoHighLevelContacts(String(query ?? "")));
  ipcMain.handle("z8l:gohighlevel-lookup", (_event, emails: string[]) =>
    lookupGoHighLevelContacts(Array.isArray(emails) ? emails.map(String) : []),
  );
  ipcMain.handle("z8l:gohighlevel-upsert", (_event, input: GoHighLevelUpsertInput) => upsertGoHighLevelContact(input));
  ipcMain.handle("z8l:gohighlevel-note", (_event, contactId: string, body: string) =>
    addGoHighLevelNote(String(contactId ?? ""), String(body ?? "")),
  );
  ipcMain.handle("z8l:gohighlevel-tags", (_event, contactId: string, tags: string[]) =>
    addGoHighLevelTags(String(contactId ?? ""), Array.isArray(tags) ? tags.map(String) : []),
  );
  ipcMain.handle("z8l:gohighlevel-task", (_event, input: GoHighLevelTaskInput) => createGoHighLevelTask(input));
  ipcMain.handle("z8l:gohighlevel-workflows", () => listGoHighLevelWorkflows());
  ipcMain.handle("z8l:gohighlevel-enroll", (_event, contactId: string, workflowId: string) =>
    enrollGoHighLevelWorkflow(String(contactId ?? ""), String(workflowId ?? "")),
  );
  ipcMain.handle("z8l:gohighlevel-email-history", (_event, email: string) =>
    gohighlevelEmailHistory(String(email ?? "")),
  );
  ipcMain.handle("z8l:gohighlevel-log-email", (_event, payload: GoHighLevelLogPayload) => logGoHighLevelEmail(payload));
  ipcMain.handle("z8l:slack-status", () => slackStatus(slackOAuthConfigured()));
  ipcMain.handle("z8l:slack-connect", async () => {
    await signInWithSlack();
    return slackStatus(slackOAuthConfigured());
  });
  ipcMain.handle("z8l:slack-disconnect", () => disconnectSlack());
  ipcMain.handle("z8l:slack-cancel", () => {
    cancelSlackSignIn();
  });
  ipcMain.handle("z8l:slack-list-conversations", (_event, query: string) =>
    listSlackConversations(String(query ?? "")),
  );
  ipcMain.handle("z8l:slack-send", (_event, payload: SlackSendPayload) => countedPlugin("slack", () => sendEmailToSlack(payload)));
  ipcMain.handle("z8l:linear-status", () => linearStatus(linearOAuthConfigured()));
  ipcMain.handle("z8l:linear-connect", async () => {
    await signInWithLinear();
    return linearStatus(linearOAuthConfigured());
  });
  ipcMain.handle("z8l:linear-disconnect", () => {
    linearTokenStore.clear();
    return linearStatus(linearOAuthConfigured());
  });
  ipcMain.handle("z8l:linear-cancel", () => {
    cancelLinearSignIn();
  });
  ipcMain.handle("z8l:linear-browse", (_event, query: string) => browseLinear(String(query ?? "")));
  ipcMain.handle("z8l:linear-attach", (_event, input: LinearAttachInput) => countedPlugin("linear", () => attachLinearIssue(input)));
  ipcMain.handle("z8l:linear-create", (_event, input: LinearCreateInput) => countedPlugin("linear", () => createLinearIssue(input)));
  ipcMain.handle("z8l:linear-update-team", (_event, input: { issueId?: string; teamId?: string }) =>
    countedPlugin("linear", () => updateLinearIssueTeam(String(input?.issueId ?? ""), String(input?.teamId ?? ""))),
  );
  ipcMain.handle("z8l:ticktick-status", () => ticktickStatus());
  ipcMain.handle("z8l:ticktick-set-token", (_event, token: string) => setTickTickToken(String(token ?? "")));
  ipcMain.handle("z8l:ticktick-disconnect", () => clearTickTickToken());
  ipcMain.handle("z8l:ticktick-projects", () => listTickTickProjects());
  ipcMain.handle("z8l:ticktick-tags", () => listTickTickTags());
  ipcMain.handle("z8l:ticktick-create", (_event, input: TickTickCreateInput) =>
    countedPlugin("ticktick", () =>
      createTickTickTask({
      title: String(input?.title ?? ""),
      projectId: String(input?.projectId ?? ""),
      content: String(input?.content ?? ""),
      dueDate: typeof input?.dueDate === "string" ? input.dueDate : "",
      timeZone: typeof input?.timeZone === "string" ? input.timeZone : "",
        tags: Array.isArray(input?.tags) ? input.tags.map(String) : [],
      }),
    ),
  );
  ipcMain.handle("z8l:open-ticktick-link", (_event, url: unknown) => {
    if (typeof url !== "string" || !allowedTickTickUrl(url)) return false;
    return shell.openExternal(url).then(
      () => true,
      () => false,
    );
  });
  ipcMain.handle("z8l:linear-open-draft", async (_event, input: { title?: string; description?: string; teamId?: string }) => {
    const url = await linearDraftUrl({
      title: String(input?.title ?? ""),
      description: String(input?.description ?? ""),
      teamId: typeof input?.teamId === "string" ? input.teamId : "",
    });
    try {
      await shell.openExternal(url);
    } catch {
      await shell.openExternal(url.replace(/^linear:\/\//, "https://"));
    }
  });
  ipcMain.handle("z8l:display-portrait", (event) => {
    const win = windowFrom(event);
    return win ? windowDisplayPortrait(win) : false;
  });
  ipcMain.handle("z8l:set-theme", (event, theme: "system" | "light" | "dark") => {
    nativeTheme.themeSource = theme;
    windowFrom(event)?.setBackgroundColor(chromeBackground());
  });
  ipcMain.handle("z8l:download-folder", () => downloadFolderInfo());
  ipcMain.handle("z8l:choose-download-folder", async () => {
    const current = downloadFolderInfo();
    const result = await dialog.showOpenDialog({
      title: "Choose download folder",
      defaultPath: current.path,
      properties: ["openDirectory", "createDirectory"],
    });
    const picked = result.filePaths[0];
    if (result.canceled || !picked) return current;
    prefsStore.save({ downloadDir: picked });
    return downloadFolderInfo();
  });
  ipcMain.handle("z8l:reset-download-folder", () => {
    prefsStore.save({ downloadDir: null });
    return downloadFolderInfo();
  });
  ipcMain.handle("z8l:show-in-folder", (_event, filePath: unknown) => {
    if (typeof filePath !== "string" || !filePath) return false;
    const folder = downloadFolderInfo().path;
    if (!downloadPathAllowed(folder, filePath)) return false;
    if (!fs.existsSync(filePath)) return false;
    shell.showItemInFolder(filePath);
    return true;
  });
  ipcMain.handle("z8l:app-icon", () => prefsStore.load().appIcon);
  // What Settings needs to draw the picker: the Mac's real appearance (not the in-app light/dark
  // override) and whether the pick is kept on the app while z8l is quit.
  ipcMain.handle("z8l:app-icon-info", () => ({ deviceDark: deviceIsDark(), persists: appIconPersists() }));
  ipcMain.handle("z8l:set-app-icon", (_event, style: string) => {
    if (!isAppIconStyle(style)) return prefsStore.load().appIcon;
    return setAppIconStyle(style);
  });
  ipcMain.handle("z8l:plugin-secrets", () => loadPluginSecrets());
  ipcMain.handle("z8l:plugin-secret-set", (_event, kind: unknown, key: unknown) => {
    if (kind !== "grok" && kind !== "muse") return loadPluginSecrets();
    return savePluginSecret(kind, String(key ?? ""));
  });
  ipcMain.handle("z8l:set-crash-reports-enabled", (_event, on: unknown) => {
    setTelemetryEnabled(crashDeps(), "crash", on === true);
    if (on === true) void flushCrashQueue(crashDeps());
  });
  ipcMain.handle("z8l:set-usage-stats-enabled", (_event, on: unknown) => {
    setTelemetryEnabled(crashDeps(), "usage", on === true);
    if (on === true) void flushUsageStats(usageDeps());
    else {
      clearUsageCounters(userDataDir());
      // Opt-out purge: queued + persisted analytics are dropped, not held.
      analyticsBatcher?.purge();
      purgePosthogQueue(path.join(userDataDir(), "crash-reports"));
    }
  });
  ipcMain.on("z8l:renderer-error", (_event, payload: unknown) => {
    const raw = (payload ?? {}) as { name?: unknown; message?: unknown; stack?: unknown; source?: unknown };
    const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : null);
    reportCrash({
      errorType: "renderer-error",
      errorName: text(raw.name, 200),
      message: text(raw.message, 2_000),
      stack: text(raw.stack, 32_000),
      source: text(raw.source, 80),
    });
  });
  const currentSettingsArchive = (uiSettings: unknown) =>
    buildSettingsArchive({
      uiSettings: {
        ...prefsStore.loadUiSettingsRaw(),
        ...(uiSettings && typeof uiSettings === "object" && !Array.isArray(uiSettings)
          ? (uiSettings as Record<string, unknown>)
          : {}),
      },
      shortcuts: prefsStore.loadShortcuts(),
      appIcon: prefsStore.load().appIcon,
      contactOverrides: loadContactOverrides(),
      contactNotes: loadContactNotes(),
    });
  /** Write a text file into Downloads, uniquifying the name instead of overwriting. */
  const saveToDownloads = (filename: string, contents: string): string => {
    const safe = path.basename(filename).replace(/[\\/:*?"<>|]/g, " ").trim() || "z8l-download.json";
    const dir = app.getPath("downloads");
    const ext = path.extname(safe);
    const stem = ext ? safe.slice(0, -ext.length) : safe;
    let filePath = path.join(dir, safe);
    for (let n = 2; fs.existsSync(filePath); n += 1) filePath = path.join(dir, `${stem} ${n}${ext}`);
    fs.writeFileSync(filePath, contents, { mode: 0o600 });
    return filePath;
  };
  ipcMain.handle("z8l:export-settings-json", async (_event, uiSettings: unknown) => {
    try {
      const archive = currentSettingsArchive(uiSettings);
      const filePath = saveToDownloads(settingsJsonFilename(), serializeSettingsArchive(archive));
      return { ok: true, path: filePath, filename: path.basename(filePath) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Could not export settings." };
    }
  });
  ipcMain.handle("z8l:save-download-file", async (_event, filename: unknown, contents: unknown) => {
    try {
      if (typeof filename !== "string" || typeof contents !== "string" || contents.length > 2_000_000) {
        return { ok: false, error: "Could not save that file." };
      }
      const filePath = saveToDownloads(filename, contents);
      return { ok: true, path: filePath, filename: path.basename(filePath) };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Could not save that file." };
    }
  });
  ipcMain.handle("z8l:export-settings", async (event, uiSettings: unknown) => {
    const win = windowFrom(event);
    const picked = win
      ? await dialog.showSaveDialog(win, {
          title: "Export settings",
          defaultPath: "z8l-settings.z8l",
          filters: [{ name: "z8l settings", extensions: ["z8l", "json"] }],
        })
      : await dialog.showSaveDialog({
          title: "Export settings",
          defaultPath: "z8l-settings.z8l",
          filters: [{ name: "z8l settings", extensions: ["z8l", "json"] }],
        });
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
    const filePath = picked.filePath.toLowerCase().endsWith(".z8l") ? picked.filePath : `${picked.filePath}.z8l`;
    try {
      const archive = currentSettingsArchive(uiSettings);
      fs.writeFileSync(filePath, serializeSettingsArchive(archive), { mode: 0o600 });
      return { ok: true, path: filePath };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Could not export settings." };
    }
  });
  ipcMain.handle("z8l:import-settings", async (event) => {
    const win = windowFrom(event);
    const picked = win
      ? await dialog.showOpenDialog(win, {
          title: "Import settings",
          properties: ["openFile"],
          filters: [{ name: "z8l settings", extensions: ["z8l", "json"] }],
        })
      : await dialog.showOpenDialog({
          title: "Import settings",
          properties: ["openFile"],
          filters: [{ name: "z8l settings", extensions: ["z8l", "json"] }],
        });
    const filePath = picked.filePaths[0];
    if (picked.canceled || !filePath) return { ok: false, canceled: true };
    try {
      const archive = parseSettingsArchive(fs.readFileSync(filePath, "utf8"));
      const confirmOptions = {
        type: "question" as const,
        buttons: ["Cancel", "Import"],
        defaultId: 1,
        cancelId: 0,
        message: "Import these settings?",
        detail: "Your current settings will be replaced. You'll stay signed in.",
      };
      const confirm = win ? await dialog.showMessageBox(win, confirmOptions) : await dialog.showMessageBox(confirmOptions);
      if (confirm.response !== 1) return { ok: false, canceled: true };
      prefsStore.save({ uiSettings: archive.uiSettings, appIcon: archive.appIcon });
      if (archive.shortcuts) prefsStore.saveShortcuts(archive.shortcuts);
      saveContactOverrides(archive.contactOverrides);
      saveContactNotes(archive.contactNotes);
      setAppIconStyle(archive.appIcon);
      return { ok: true, uiSettings: archive.uiSettings };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Could not import settings." };
    }
  });
  ipcMain.handle("z8l:reset-settings", async (event) => {
    const win = windowFrom(event);
    const confirmOptions = {
      type: "question" as const,
      buttons: ["Cancel", "Reset"],
      defaultId: 1,
      cancelId: 0,
      message: "Reset settings",
      detail: "You'll stay signed in.",
    };
    const confirm = win ? await dialog.showMessageBox(win, confirmOptions) : await dialog.showMessageBox(confirmOptions);
    if (confirm.response !== 1) return { ok: false, canceled: true };
    try {
      prefsStore.save({ uiSettings: {}, appIcon: "system", downloadDir: null });
      prefsStore.saveShortcuts(EMPTY_SHORTCUT_PREFS);
      setAppIconStyle("system");
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Could not reset settings." };
    }
  });
  ipcMain.handle("z8l:reload-app", async (event) => {
    const win = windowFrom(event) ?? liveMainWindow();
    if (!win) return { ok: false, error: "Could not reload." };
    if (!(await rendererReachable())) return { ok: false, error: "Could not reload." };
    return reloadRendererAndWait(win);
  });
  ipcMain.handle("z8l:ui-settings", () => prefsStore.loadUiSettings());
  ipcMain.handle("z8l:set-ui-settings", (_event, settings: unknown, rev: unknown) =>
    prefsStore.saveUiSettings(settings, typeof rev === "number" ? rev : 0),
  );
  ipcMain.on("z8l:set-ui-settings-now", (event, settings: unknown, rev: unknown) => {
    event.returnValue = prefsStore.saveUiSettings(settings, typeof rev === "number" ? rev : 0);
  });
  ipcMain.handle("z8l:shortcut-prefs", () => prefsStore.loadShortcuts());
  ipcMain.handle("z8l:set-shortcut-prefs", (_event, shortcuts: unknown) => prefsStore.saveShortcuts(shortcuts));
  ipcMain.on("z8l:menu-shortcuts", (_event, items: unknown) => {
    const next = groupMenuItems(sanitizeMenuItems(items));
    const stamp = JSON.stringify(next);
    // Rebuilding the native menu is what makes the menu bar flash. Only do it when the rows changed.
    if (stamp === menuGroupsStamp) return;
    menuGroupsStamp = stamp;
    menuGroups = next;
    installAppMenu();
  });
  ipcMain.handle("z8l:window-close", (event) => {
    windowFrom(event)?.close();
  });
  ipcMain.handle("z8l:window-minimize", (event) => {
    windowFrom(event)?.minimize();
  });
  ipcMain.handle("z8l:window-zoom", (event) => {
    const win = windowFrom(event);
    if (!win) return;
    // The green traffic light is macOS full screen (its own Space), not zoom-to-fill.
    win.setFullScreen(!win.isFullScreen());
  });
  ipcMain.handle("z8l:set-custom-traffic-lights", (event, _ready: boolean) => {
    if (process.platform !== "darwin") return;
    windowFrom(event)?.setWindowButtonVisibility(false);
  });
  ipcMain.handle("z8l:notification-access", () => notificationAccess());
  ipcMain.handle("z8l:request-notification-access", () => requestNotificationPermission());
  ipcMain.handle("z8l:notification-policy", () => ({
    focused: BrowserWindow.getFocusedWindow() != null,
    remote: apnsRegistered(),
  }));
  ipcMain.on("z8l:renderer-ready", (event) => {
    if (event.sender === liveMainWindow()?.webContents) {
      notificationOpens.markRendererReady();
      const win = liveMainWindow();
      if (win) showMainWindowWhenReady(win);
    }
  });
  ipcMain.on("z8l:opened-conversation", (event, id: unknown) => {
    if (event.sender === liveMainWindow()?.webContents && typeof id === "string") notificationOpens.acknowledge(id);
  });
  ipcMain.handle("z8l:copy-otp", (_event, code: unknown) => {
    if (typeof code !== "string" || !isOtpCode(code)) return false;
    clipboard.writeText(code);
    return true;
  });
  ipcMain.handle("z8l:show-notification", (_event, payload: DesktopNotificationPayload) => {
    if (!payload || typeof payload.title !== "string" || typeof payload.body !== "string") {
      return { ok: false, reason: "invalid" as const, detail: "Notification is missing a title or body." };
    }
    if (!payload.title.trim() && !payload.body.trim()) {
      return { ok: false, reason: "invalid" as const, detail: "Notification is missing a title or body." };
    }
    const conversationID = typeof payload.conversationID === "string" ? payload.conversationID : undefined;
    const gmailThreadID =
      typeof payload.gmailThreadID === "string" && payload.gmailThreadID.trim()
        ? payload.gmailThreadID.trim()
        : conversationID
          ? syncWorker.conversationRefs().find((ref) => ref.id === conversationID)?.gmailThreadID
          : undefined;
    return showDesktopNotification({
      title: payload.title,
      subtitle: typeof payload.subtitle === "string" ? payload.subtitle : undefined,
      body: payload.body,
      iconDataURL: typeof payload.iconDataURL === "string" ? payload.iconDataURL : undefined,
      conversationID,
      gmailThreadID,
    });
  });
  ipcMain.handle("z8l:notification-dismiss", async (_event, payload: { threadId?: unknown; unreadCount?: unknown }) => {
    const threadId = typeof payload?.threadId === "string" ? payload.threadId : "";
    if (!threadId.trim()) return false;
    dismissThreadNotification(threadId);
    const unreadCount = typeof payload?.unreadCount === "number" ? payload.unreadCount : undefined;
    return postNotificationDismiss({ threadId, unreadCount });
  });
  ipcMain.handle("z8l:schedule-snooze-notification", (_event, payload: SnoozeNotificationPayload) => {
    if (!payload || typeof payload.conversationID !== "string" || typeof payload.fireAt !== "string") {
      return { ok: false, reason: "invalid" as const, detail: "Reminder is missing a conversation or time." };
    }
    return scheduleSnoozeNotification({
      conversationID: payload.conversationID,
      fireAt: payload.fireAt,
      title: typeof payload.title === "string" ? payload.title : "",
      subtitle: typeof payload.subtitle === "string" ? payload.subtitle : undefined,
      body: typeof payload.body === "string" ? payload.body : "",
    });
  });
  ipcMain.handle("z8l:cancel-snooze-notification", (_event, conversationID: string) => {
    return cancelSnoozeNotification(String(conversationID ?? ""));
  });
  ipcMain.handle("z8l:cancel-all-snooze-notifications", () => cancelAllSnoozeNotifications());
  ipcMain.handle("z8l:delivered-mail-notifications", () => deliveredMailNotificationIDs());
  ipcMain.handle("z8l:dismiss-mail-notifications", (_event, payload: { clearAll?: boolean; conversationIDs?: unknown }) => {
    const clearAll = payload?.clearAll === true;
    const ids = Array.isArray(payload?.conversationIDs)
      ? payload.conversationIDs.filter((id): id is string => typeof id === "string")
      : [];
    if (clearAll) {
      dismissAllMailNotifications();
      return cancelAllMailNotifications();
    }
    dismissMailNotifications(ids);
    return cancelMailNotifications(ids);
  });
  ipcMain.handle("z8l:mail-watch-prefs", (_event, payload: MailWatchPrefs) => {
    const next: MailWatchPrefs = {
      enabled: payload?.enabled !== false,
      mutedSenders: Array.isArray(payload?.mutedSenders) ? payload.mutedSenders.filter((item) => typeof item === "string") : [],
      mutedThreadIDs: Array.isArray(payload?.mutedThreadIDs) ? payload.mutedThreadIDs.filter((item) => typeof item === "string") : [],
      skipLabelIds: Array.isArray(payload?.skipLabelIds) ? payload.skipLabelIds.filter((item) => typeof item === "string") : [],
    };
    writeMailWatchPrefs(next);
    syncMailWatchAgent(next.enabled);
    syncApnsCheckIn();
  });
  ipcMain.handle("z8l:post-webhook", (_event, payload: WebhookPostPayload) => countedPlugin("grok", () => postJsonWebhook(payload)));
  ipcMain.handle("z8l:muse-open", () => openMuseInbox());
  ipcMain.handle("z8l:muse-post", (_event, payload: MusePostPayload) => countedPlugin("muse", () => postMuseJob(payload)));
  ipcMain.handle("z8l:typing", () => typing.snapshot());
  ipcMain.on("z8l:typing-set", (event, payload: unknown) => {
    rememberTypingSender(event.sender);
    typing.setView(event.sender.id, payload);
  });
  ipcMain.handle("z8l:set-badge-count", (_event, count: number) => {
    const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    if (process.platform === "darwin") {
      app.dock?.setBadge(n > 0 ? (n > 99 ? "99+" : String(n)) : "");
      return;
    }
    app.setBadgeCount(n);
  });
  ipcMain.handle("z8l:clipboard-files", () => readClipboardFiles());
  registerDriveIpc();
  ipcMain.handle("z8l:read-dropped-file", (_event, filePath: unknown) => readDroppedFile(filePath));
  ipcMain.handle("z8l:app-version", () => appUpdateInfo());
  // Renderer analytics: main re-sanitizes against the event/prop allowlists,
  // so a renderer bug cannot send mail content or arbitrary events.
  ipcMain.handle("z8l:analytics-capture", (_event, event: unknown, props: unknown) => {
    const clean = sanitizeAnalyticsEvent(event, props);
    if (clean) captureAnalytics(clean.event, clean.properties);
  });
  ipcMain.handle("z8l:check-for-updates", async () => {
    try {
      const status = await checkAndDownloadUpdate();
      captureAnalytics("update_checked", { result: status.phase, update_version: status.version });
      return status;
    } catch (error) {
      captureAnalytics("update_checked", { result: "error" });
      throw error;
    }
  });
  ipcMain.handle("z8l:install-update", () => {
    const status = installDownloadedUpdate();
    // Only a real restart-to-install counts; idle/error phases install nothing.
    if (status.phase === "restarting") captureAnalytics("update_installed", { update_version: status.version });
    return status;
  });
}

/** Menus the renderer builds from its keymap. Accelerators are display only, so the renderer still gets the key. */
let menuGroups: MenuGroup[] = [];
let menuGroupsStamp = "";

function keymapMenus(): Electron.MenuItemConstructorOptions[] {
  return menuGroups.map((group) => ({
    label: group.label,
    submenu: group.items.map((item) => ({
      // macOS has no display-only accelerator, so bare keys go in the label (see menuAccelerator).
      label: item.hint ? `${item.label}    ${item.hint}` : item.label,
      ...(item.accelerator ? { accelerator: item.accelerator } : {}),
      ...(typeof item.checked === "boolean" ? { type: "checkbox" as const, checked: item.checked } : {}),
      registerAccelerator: false,
      click: (_menuItem: Electron.MenuItem, win: Electron.BaseWindow | undefined) => {
        const target = win && "webContents" in win ? (win as BrowserWindow) : BrowserWindow.getFocusedWindow();
        if (target) sendToWebContents(target.webContents, "z8l:menu-action", item.id);
      },
    })),
  }));
}

function installAppMenu() {
  const isMac = process.platform === "darwin";
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: APP_NAME,
            submenu: [
              { role: "about" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : [
          {
            label: "File",
            submenu: [{ role: "quit" as const }],
          },
        ]),
    {
      label: "Edit",
      submenu: [
        { role: "undo", registerAccelerator: false },
        { role: "redo", registerAccelerator: false },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    ...keymapMenus(),
    {
      label: "View",
      submenu: [{ role: "toggleDevTools" }],
    },
    {
      label: "Window",
      submenu: isMac
        ? [{ role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }]
        : [{ role: "minimize" }, { role: "zoom" }, { role: "close" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function isDirectory(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

function downloadFolderInfo(): { path: string; custom: boolean } {
  const saved = prefsStore.load().downloadDir;
  const downloads = app.getPath("downloads");
  const folder = resolveDownloadDir(saved, downloads, isDirectory);
  return { path: folder, custom: Boolean(saved && folder === saved) };
}

/** Save attachment downloads into the chosen folder. No Save dialog. Tell the window the saved path. */
function installSilentDownloads() {
  session.defaultSession.on("will-download", (_event, item, webContents) => {
    if (!isSilentDownloadURL(item.getURL())) return;
    const { path: folder } = downloadFolderInfo();
    item.setSavePath(uniqueSavePath(folder, item.getFilename(), (candidate) => fs.existsSync(candidate)));
    item.once("done", (_done, state) => {
      const saved = state === "completed" ? item.getSavePath() : "";
      webContents.send("z8l:download-saved", { filename: item.getFilename(), path: saved });
    });
  });
}

function stripImageReferrers(ses: Electron.Session) {
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    if (details.resourceType !== "image") {
      callback({ requestHeaders: details.requestHeaders });
      return;
    }
    const requestHeaders = { ...details.requestHeaders };
    delete requestHeaders.Referer;
    delete requestHeaders.referer;
    callback({ requestHeaders });
  });
}

// Observability first: a packaged build's console goes to a rotating log
// file, native crashes are captured locally (never uploaded), and main
// exceptions/rejections are logged instead of vanishing.
try {
  const logFile = installAppLog(path.join(userDataDir(), "logs"));
  crashLogFile = logFile;
  installCrashHandlers(undefined, (kind, error) =>
    reportCrash({
      errorType: kind === "uncaughtException" ? "main-uncaught" : "main-unhandled-rejection",
      error,
      source: "main",
    }),
  );
  crashReporter.start({ uploadToServer: false, compress: true });
  console.log(`[z8l] logging to ${logFile}`);
} catch (error) {
  console.log("[z8l] log setup failed:", error instanceof Error ? error.message : error);
}


const startup = createStartupTimer();

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  startup.mark("when-ready");
  if (mailWatchProcess) {
    startMailWatch();
    return;
  }
  // Same image as the pre-ready call, so no visible change; covers the case
  // where macOS ignored the Dock update before launch finished.
  applyDockIcon(undefined, { force: true });
  applySavedTheme();
  writeAppPresence();
  stripImageReferrers(session.defaultSession);
  installDictationPermissions(session.defaultSession);
  installSilentDownloads();
  protocol.handle(AVATAR_SCHEME, (request) => {
    const file = avatarFileForRequest(request.url);
    if (!file) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });
  protocol.handle(BLOB_SCHEME, (request) => {
    const blob = blobStore.fileForRequest(request.url);
    if (!blob) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(blob.file).href);
  });
  protocol.handle(IMAGE_CACHE_SCHEME, async (request) => {
    const remote = parseImageCacheRequest(request.url);
    if (!remote) return new Response("Not found", { status: 404 });
    const cached = await imageDiskCache.load(remote);
    if (!cached) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(cached.file).href);
  });
  installAppMenu();
  setContactOverridesPath(contactOverridesPath);
  setContactNotesPath(contactNotesPath);
  migratePluginSecrets();
  registerIpc();
  syncWorker.onGoogleConnected = () => fillMainWindowToWorkArea();
  // Everything above is what the renderer needs to load and boot: protocols,
  // session handlers, menu, and IPC. The window is created now so the
  // renderer parses in parallel with the service setup below, instead of
  // boot serializing every service before the first window exists.
  startup.mark("pre-window");
  createWindow();
  // No launch dictation prewarm: the helper is ~31 MB footprint for the first 15 idle minutes
  // of every launch, and the renderer already prewarms on composer-visible and on dictation
  // button hover/focus, which is where the spawn latency actually hides.
  // Wired after the first window exists, so a click that launched z8l never opens a second one.
  // Clicks that arrived earlier were held in notifications.ts and run now.
  setNotificationOpenHandler((raw, source) => notificationOpens.request(raw, source));
  setMailNotificationClickHandler((threadId, conversationID) => {
    const conversation = syncWorker.conversationForThread(threadId);
    const unread = conversation?.unread === true;
    const unreadCount = syncWorker.unreadInboxThreadIDs().size;
    void handleMailNotificationClick({
      threadId,
      unread,
      unreadCount: unread ? Math.max(0, unreadCount - 1) : unreadCount,
      focusAndOpen: () => showMainWindow(),
      markRead: () => {
        const id = conversation?.id ?? conversationID;
        if (id) void syncWorker.markRead(id);
      },
      closeLocal: (id) => {
        dismissThreadNotification(id);
      },
      dismissRemote: (payload) => {
        void postNotificationDismiss(payload);
      },
    });
  });
  // If macOS still ate the first window during crash recovery, put one on screen.
  setTimeout(() => {
    const open = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed());
    if (open.length === 0) {
      createWindow();
      return;
    }
    for (const win of open) {
      if (!win.isVisible()) win.show();
    }
  }, 600);
  void followSnoozeNotificationClick({ includeDelivered: true });
  const watchedAtLaunch = takePendingConversationOpen();
  if (watchedAtLaunch) deliverConversationOpen(watchedAtLaunch, "mailwatch");
  startup.mark("window-created");
  const syncApnsPresence = () => setApnsPresence(BrowserWindow.getFocusedWindow() != null);
  app.on("browser-window-focus", () => {
    syncApnsPresence();
    syncWorker.setWindowFocused(true);
    void probeForUpdate();
  });
  app.on("browser-window-blur", () => {
    setTimeout(() => {
      syncApnsPresence();
      syncWorker.setWindowFocused(BrowserWindow.getFocusedWindow() != null);
    }, 0);
  });
  bindMailWake({
    powerMonitor,
    target: syncWorker,
  });
  syncWorker.restore();
  syncWorker.onMailboxChange(() => {
    notificationOpens.mailboxChanged();
    closeReadMailNotifications(syncWorker.unreadInboxThreadIDs());
  });
  syncWorker.onNotificationDismiss((payload) => {
    const event = parseNotificationDismiss(payload);
    if (!event) return;
    dismissThreadNotification(event.threadId);
    const conversation = syncWorker.conversationForThread(event.threadId);
    if (conversation) {
      dismissMailNotifications([conversation.id, event.threadId, `thread:${event.threadId}`]);
      void cancelMailNotifications([conversation.id, event.threadId, `thread:${event.threadId}`]);
    }
    broadcastToWindows("z8l:notification-dismiss", {
      threadId: event.threadId,
      unreadCount: event.unreadCount,
      conversationID: conversation?.id,
    });
    syncWorker.syncAfterRemoteDismiss();
  });
  startup.mark("restore-done");
  nativeTheme.on("updated", () => {
    const color = chromeBackground();
    for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(color);
    // System and Clear depend on the Mac's light or dark mode. Light and Dark never change.
    const pick = prefsStore.load().appIcon;
    if (pick === "system" || pick === "clear") applyDockIcon(pick);
  });
  app.on("activate", () => {
    const open = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed());
    if (open.length === 0) createWindow();
    else {
      for (const win of open) {
        if (win.isMinimized()) win.restore();
        win.show();
      }
      (open.find((win) => win.isFocused()) ?? open[0])?.focus();
    }
    checkNotificationClicks();
  });
  // Services the first paint does not need. One tick later, after the
  // renderer has had the main thread for its boot IPC.
  setImmediate(() => {
    syncMailWatchAgent(readMailWatchPrefs().enabled);
    preloadFileDragIcons(path.join(app.getPath("temp"), "z8l-drag-icons"));
    bindAppUpdater();
    startTelemetry();
    primeNotificationCenter();
    primeScheduledNotifications(notificationActivationPath(), () => {
      const watched = takePendingConversationOpen();
      if (watched) deliverConversationOpen(watched, "mailwatch");
    });
    startApns(
      () => {
        void syncWorker.poll();
      },
      () => syncWorker.syncedHistoryID(),
    );
    typing.start();
    void deviceSyncService().start();
    startTypingBench();
    startLocalSearch({ onMailboxChange: (fn) => syncWorker.onMailboxChange(fn), signedInAccount: () => syncWorker.signedInAccount() });
    startup.mark("deferred-services");
    startup.report();
  });
});

let apnsQuietSent = false;

app.on("before-quit", (event) => {
  markQuitting();
  saveMainWindowPlacement();
  if (mailWatchProcess) return;
  prepareQuitWithStagedUpdate();
  for (const timer of dragReleaseTimers.values()) clearTimeout(timer);
  dragReleaseTimers.clear();
  attachmentFiles?.clear();
  clearAppPresence();
  syncWorker.flushCache();
  deviceSync?.stop();
  typing.stop();
  unloadWarmHelper();
  if (apnsQuietSent) return;
  apnsQuietSent = true;
  event.preventDefault();
  endAnalyticsSession();
  // Flush queued undo-sends so quitting inside the undo window sends the mail
  // instead of losing it. Cap the wait: the queue is durable, so anything
  // still unsent at the cap completes on next launch, and an offline Mac
  // must not hold up quitting (Squirrel can't swap the app until z8l exits).
  void Promise.race([
    Promise.allSettled([
      markApnsQuiet(),
      syncWorker.flushQueuedSends(),
      // Awaited (bounded by the race cap): fire-and-forget here lost the
      // upload whenever APNs/queue settled before the fetch finished.
      flushUsageStats(usageDeps(), { includeToday: true }),
      flushCrashQueue(crashDeps()),
      // Bounded inside (1.5s) so analytics never holds up quitting.
      flushAnalytics(),
    ]),
    new Promise<void>((resolve) => setTimeout(resolve, 15_000)),
  ]).finally(() => app.quit());
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
