import { app, BrowserWindow, ipcMain, Menu, nativeTheme, shell, type IpcMainInvokeEvent } from "electron";
import path from "node:path";
import { applyDockIcon, isAppIconStyle, loadAppIcon, setAppIconStyle } from "./appIcon.js";
import { googleConfig } from "./config.js";
import { draftStatus, generateDraftReply } from "./appleIntelligence.js";
import { prefsStore } from "./mailStore.js";
import { attachEditableContextMenu, enableSpellcheck } from "./spellcheck.js";
import { syncWorker } from "./syncWorker.js";
import type { DataMode } from "./types.js";

const APP_NAME = "z8l";
app.setName(APP_NAME);
app.setAboutPanelOptions({ applicationName: APP_NAME });
if (process.platform === "win32") app.setAppUserModelId("app.z8l.desktop");
process.title = APP_NAME;

const desktopRoot = googleConfig.desktopRoot;
const devUrl = process.env.VITE_DEV_SERVER_URL;

function chromeBackground() {
  return nativeTheme.shouldUseDarkColors ? "#111111" : "#f6f6f4";
}

function windowFrom(event: IpcMainInvokeEvent) {
  return BrowserWindow.fromWebContents(event.sender);
}

function createWindow() {
  const icon = loadAppIcon(prefsStore.load().appIcon);
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 880,
    minHeight: 560,
    title: "z8l",
    show: false,
    titleBarStyle: "hidden",
    backgroundColor: chromeBackground(),
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(desktopRoot, "electron/preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      scrollBounce: true,
      spellcheck: true,
    },
  });

  enableSpellcheck(win.webContents.session);
  attachEditableContextMenu(win);

  if (process.platform === "darwin") {
    win.setWindowButtonVisibility(false);
  }

  win.once("ready-to-show", () => win.show());
  win.on("focus", () => {
    void syncWorker.poll();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });

  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(desktopRoot, "dist/index.html"));
  }
}

function registerIpc() {
  ipcMain.handle("z8l:bootstrap", () => syncWorker.bootstrap());
  ipcMain.handle("z8l:set-data-mode", (_event, mode: DataMode) => syncWorker.setDataMode(mode));
  ipcMain.handle("z8l:google-sign-in", () => syncWorker.signIn());
  ipcMain.handle("z8l:google-sign-out", () => syncWorker.signOut());
  ipcMain.handle("z8l:google-cancel", () => {
    syncWorker.cancelSignIn();
  });
  ipcMain.handle("z8l:resync", () => syncWorker.resync());
  ipcMain.handle("z8l:hydrate-thread", (_event, id: string) => syncWorker.hydrateThread(id));
  ipcMain.handle("z8l:archive", (_event, id: string) => syncWorker.archive(id));
  ipcMain.handle("z8l:unarchive", (_event, id: string) => syncWorker.unarchive(id));
  ipcMain.handle("z8l:trash", (_event, id: string) => syncWorker.trash(id));
  ipcMain.handle("z8l:mark-read", (_event, id: string) => syncWorker.markRead(id));
  ipcMain.handle("z8l:mark-unread", (_event, id: string) => syncWorker.markUnread(id));
  ipcMain.handle("z8l:pin", (_event, id: string, pinned: boolean) => syncWorker.pin(id, pinned));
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
  ipcMain.handle("z8l:draft-status", () => draftStatus());
  ipcMain.handle("z8l:draft-reply", (_event, prompt: string) => generateDraftReply(prompt));
  ipcMain.handle("z8l:set-theme", (event, theme: "system" | "light" | "dark") => {
    nativeTheme.themeSource = theme;
    windowFrom(event)?.setBackgroundColor(chromeBackground());
  });
  ipcMain.handle("z8l:app-icon", () => prefsStore.load().appIcon);
  ipcMain.handle("z8l:set-app-icon", (_event, style: string) => {
    if (!isAppIconStyle(style)) return prefsStore.load().appIcon;
    return setAppIconStyle(style);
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
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.handle("z8l:set-custom-traffic-lights", (event, _ready: boolean) => {
    if (process.platform !== "darwin") return;
    windowFrom(event)?.setWindowButtonVisibility(false);
  });
  ipcMain.handle("z8l:set-badge-count", (_event, count: number) => {
    const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    if (process.platform === "darwin") {
      app.dock?.setBadge(n > 0 ? (n > 99 ? "99+" : String(n)) : "");
      return;
    }
    app.setBadgeCount(n);
  });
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
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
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

app.whenReady().then(() => {
  applyDockIcon();
  installAppMenu();
  registerIpc();
  syncWorker.restore();
  createWindow();
  nativeTheme.on("updated", () => {
    const color = chromeBackground();
    for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(color);
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
