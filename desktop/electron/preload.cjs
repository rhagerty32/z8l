const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("z8l", {
  platform: process.platform,
  bootstrap: () => ipcRenderer.invoke("z8l:bootstrap"),
  setDataMode: (mode) => ipcRenderer.invoke("z8l:set-data-mode", mode),
  googleSignIn: () => ipcRenderer.invoke("z8l:google-sign-in"),
  googleSignOut: () => ipcRenderer.invoke("z8l:google-sign-out"),
  googleCancel: () => ipcRenderer.invoke("z8l:google-cancel"),
  resync: () => ipcRenderer.invoke("z8l:resync"),
  hydrateThread: (id) => ipcRenderer.invoke("z8l:hydrate-thread", id),
  archive: (id) => ipcRenderer.invoke("z8l:archive", id),
  trash: (id) => ipcRenderer.invoke("z8l:trash", id),
  markRead: (id) => ipcRenderer.invoke("z8l:mark-read", id),
  markUnread: (id) => ipcRenderer.invoke("z8l:mark-unread", id),
  pin: (id, pinned) => ipcRenderer.invoke("z8l:pin", id, pinned),
  renamePerson: (email, name) => ipcRenderer.invoke("z8l:rename-person", email, name),
  draftStatus: () => ipcRenderer.invoke("z8l:draft-status"),
  draftReply: (prompt) => ipcRenderer.invoke("z8l:draft-reply", prompt),
  setTheme: (theme) => ipcRenderer.invoke("z8l:set-theme", theme),
  windowClose: () => ipcRenderer.invoke("z8l:window-close"),
  windowMinimize: () => ipcRenderer.invoke("z8l:window-minimize"),
  windowZoom: () => ipcRenderer.invoke("z8l:window-zoom"),
  setCustomTrafficLights: (ready) => ipcRenderer.invoke("z8l:set-custom-traffic-lights", ready),
  onSnapshot: (callback) => {
    const handler = (_event, snapshot) => callback(snapshot);
    ipcRenderer.on("z8l:snapshot", handler);
    return () => ipcRenderer.removeListener("z8l:snapshot", handler);
  },
  onSyncProgress: (callback) => {
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on("z8l:sync-progress", handler);
    return () => ipcRenderer.removeListener("z8l:sync-progress", handler);
  },
});

function markElectron() {
  try {
    document.documentElement.classList.add("electron");
    document.documentElement.dataset.platform = process.platform;
  } catch {
    /* document may not exist yet in preload */
  }
}

markElectron();
window.addEventListener("DOMContentLoaded", markElectron);
