// Harness stubs: fake Electron (records broadcasts, completes the OAuth loopback) and a fake Google.
import { registerHooks } from "node:module";
import fs from "node:fs";
import path from "node:path";
const root = process.env.Z8L_TEST_HOME;
if (!root) throw new Error("Z8L_TEST_HOME required");
fs.mkdirSync(root, { recursive: true });
const stub = `
import fs from "node:fs"; import path from "node:path";
const root = ${JSON.stringify(root)};
const noop = new Proxy(function(){}, { get(t,k){ if(k==="then") return undefined; return noop; }, apply(){ return noop; }, construct(){ return noop; } });
const events = [];
globalThis.__z8lEvents = events;
const fakeWin = { isDestroyed(){return false}, webContents: { isDestroyed(){return false}, mainFrame: { isDestroyed(){return false} }, send(channel, payload){ events.push({ t: Date.now(), channel, payload: JSON.parse(JSON.stringify(payload ?? null)) }); } } };
export const app = {
  getPath(n){ const p = path.join(root, "appdata", n); fs.mkdirSync(p,{recursive:true}); return p; },
  isPackaged:false, getName(){return "z8l"}, getVersion(){return "0.1.10"}, on(){}, once(){}, whenReady(){return Promise.resolve()},
};
export const safeStorage = { isEncryptionAvailable(){return false}, encryptString(s){return Buffer.from(s)}, decryptString(b){return b.toString("utf8")} };
export const BrowserWindow = { getAllWindows(){return [fakeWin]}, getFocusedWindow(){return null} };
export const ipcMain = { handle(){}, on(){} };
export const shell = { async openExternal(url){
  const u = new URL(url);
  const redirect = u.searchParams.get("redirect_uri");
  const state = u.searchParams.get("state");
  setTimeout(() => { fetch(redirect + "?code=fake-code&state=" + encodeURIComponent(state)).catch(()=>{}); }, 20);
}};
export const nativeTheme = { shouldUseDarkColors:false, on(){} };
export const Notification = class { static isSupported(){return false} show(){} on(){} };
export const net = {}; export const systemPreferences = {}; export const powerMonitor = { on(){} };
export const session = { defaultSession: {} }; export const dialog = {}; export const clipboard = {};
export const nativeImage = noop; export const screen = noop; export const Menu = noop; export const Tray = noop; export const globalShortcut = noop; export const protocol = noop;
export default { app, safeStorage, BrowserWindow, ipcMain, shell, nativeTheme, Notification, net, systemPreferences, powerMonitor, session, dialog, clipboard };
`;
const mockPath = path.join(root, "electron-mock.mjs");
fs.writeFileSync(mockPath, stub);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "electron") return { url: "file://" + mockPath, shortCircuit: true };
    return next(specifier, context);
  },
});

// ---- fake Google ----
const realFetch = globalThis.fetch;
export const netLog = [];
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const ids = ["t1", "t2", "t3"];
function thread(id) {
  const n = ids.indexOf(id) + 1;
  return { id, historyId: "1000", messages: [{ id: id + "m", threadId: id, labelIds: ["INBOX", "UNREAD", "CATEGORY_PERSONAL"], snippet: "Sample message " + n, internalDate: String(Date.now() - n * 3600e3),
    payload: { mimeType: "text/plain", headers: [ {name:"From", value:`Sender ${n} <sender${n}@example.com>`}, {name:"To", value:"Cooper <cooper@example.com>"}, {name:"Subject", value:"Hello from sender " + n}, {name:"Date", value:new Date(Date.now() - n * 3600e3).toUTCString()} ] } }] };
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
globalThis.fetch = async (input, init) => {
  const url = String(input && typeof input === "object" && !(input instanceof URL) && input.url ? input.url : input);
  if (url.startsWith("https://oauth2.googleapis.com/token")) { netLog.push("token"); return json({ access_token: "at", refresh_token: "rt", expires_in: 3600, token_type: "Bearer", scope: "https://www.googleapis.com/auth/gmail.modify" }); }
  if (url.startsWith("https://openidconnect.googleapis.com/v1/userinfo")) { netLog.push("userinfo"); return json({ email: "cooper@example.com", name: "Cooper" }); }
  if (url.startsWith("https://gmail.googleapis.com/")) {
    const u = new URL(url);
    const p = u.pathname.replace(/^\/gmail\/v1\//, "");
    netLog.push(p + (u.search ? "?" + u.searchParams.toString().slice(0, 60) : ""));
    if (process.env.Z8L_TEST_GMAIL_FAIL === "1") return json({ error: { code: 400, message: "Bad Request" } }, 400);
    const d = Number(process.env.Z8L_TEST_GMAIL_DELAY_MS || 0);
    if (d) await delay(d);
    if (/^users\/[^/]+\/profile$/.test(p)) return json({ emailAddress: "cooper@example.com", historyId: "1000" });
    if (/^users\/[^/]+\/threads$/.test(p)) {
      const labels = u.searchParams.getAll("labelIds");
      return json(labels.length === 0 || labels.includes("INBOX") ? { threads: ids.map((id) => ({ id })) } : {});
    }
    const m = p.match(/^users\/[^/]+\/threads\/([^/]+)$/);
    if (m) return json(thread(m[1]));
    if (/^users\/[^/]+\/labels$/.test(p)) return json({ labels: [] });
    if (/settings\/sendAs$/.test(p)) return json({ sendAs: [] });
    if (/history$/.test(p)) return json({ historyId: "1000" });
    return json({});
  }
  if (/googleapis\.com|supabase\.co/.test(url)) { netLog.push("other " + url.slice(0, 80)); return json({}); }
  return realFetch(input, init);
};
process.on("unhandledRejection", (reason) => { console.log("[test] unhandledRejection (Electron would log and keep running):", String(reason && reason.message || reason)); });
