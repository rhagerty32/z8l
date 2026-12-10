/**
 * Main-process side of local hybrid search (plan §2, §7.1). Spawns the "z8l-search" utility
 * process, gives every window its own MessagePort to it, runs the Gmail pump at background
 * priority, and forwards power state. Main never parses or ranks anything. With the flag off this
 * module does nothing at all.
 */
import { app, BrowserWindow, MessageChannelMain, powerMonitor, utilityProcess, type UtilityProcess, type WebContents } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { GmailAPIClient } from "./gmailApi.js";
import { Priority } from "./gmailQuota.js";
import { validAccessToken } from "./oauth.js";
import { mailDbPath, userDataDir } from "./paths.js";
import { localSearchEnabled } from "./localSearchFlag.js";
import { LocalSearchPump, type PowerMode, type PumpIn, type PumpOut, type PumpState } from "./localSearchPump.js";

export type LocalSearchDeps = {
  onMailboxChange: (listener: () => void) => () => void;
  signedInAccount: () => string | null;
};

type ChildMsg =
  | (PumpIn & { type: "need-threads" | "need-attachments" | "state" })
  | { type: "ready" }
  | { type: "log"; message: string }
  | { type: "capabilities"; fts: boolean; semantic: boolean; recentPassComplete: boolean; threadsIndexed: number; chunksEmbedded: number; chunksTotal: number };

const RESTART_BACKOFF_MS = [1_000, 5_000, 30_000];
const HISTORY_POLL_MS = 2 * 60_000;
const MAILBOX_DEBOUNCE_MS = 5_000;
const ACCOUNT_CHECK_MS = 30_000;

let started = false;
let child: UtilityProcess | null = null;
let childAccount: string | null = null;
let restarts = 0;
let stopping = false;
let pump: LocalSearchPump | null = null;
let mailDb: DatabaseSync | null = null;
let thermal: string = "nominal";
let suspended = false;
const windowPorts = new Map<number, Electron.MessagePortMain>();
let lastCapabilities: ChildMsg | null = null;

function log(message: string): void {
  console.log(`[z8l] local search: ${message}`);
}

function searchHostPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // Packaged: the search bundle is unpacked from the asar so its worker_thread and native deps load from disk.
  return path.join(here, "search", "searchHost.js").replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
}

function powerMode(): PowerMode {
  if (suspended || thermal === "serious" || thermal === "critical") return "paused";
  try {
    if (powerMonitor.isOnBatteryPower()) return "slow";
  } catch {
    // Not available on this platform.
  }
  return "full";
}

function sendPower(): void {
  const mode = powerMode();
  child?.postMessage({ type: "power", mode });
  pump?.setPower(mode);
}

/** Read-only `attachment_hashes` lookup. No writes, no schema change to mail.sqlite. */
function knownSha(gmailMessageId: string, partKey: string): string | null {
  try {
    if (!mailDb) {
      const file = mailDbPath();
      if (!fs.existsSync(file)) return null;
      mailDb = new DatabaseSync(file, { readOnly: true });
    }
    const row = mailDb.prepare("SELECT sha256 FROM attachment_hashes WHERE gmail_message_id = ? AND part_key = ?").get(gmailMessageId, partKey) as
      | { sha256: string }
      | undefined;
    return row?.sha256 ?? null;
  } catch {
    return null;
  }
}

async function gmailClient(): Promise<GmailAPIClient> {
  const token = await validAccessToken();
  return new GmailAPIClient(token, { priority: Priority.background });
}

function attachWindow(contents: WebContents): void {
  if (!child || contents.isDestroyed()) return;
  const { port1, port2 } = new MessageChannelMain();
  windowPorts.get(contents.id)?.close();
  windowPorts.set(contents.id, port2);
  child.postMessage({ type: "attach-port" }, [port1]);
  contents.postMessage("z8l:local-search-port", null, [port2]);
}

function attachAllWindows(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.webContents.isLoading()) continue;
    attachWindow(win.webContents);
  }
}

function spawn(account: string): void {
  if (stopping) return;
  childAccount = account;
  const proc = utilityProcess.fork(searchHostPath(), [], { serviceName: "z8l-search", stdio: "pipe" });
  child = proc;
  proc.stdout?.on("data", (chunk: Buffer) => process.stdout.write(`[z8l-search] ${chunk}`));
  proc.stderr?.on("data", (chunk: Buffer) => process.stderr.write(`[z8l-search] ${chunk}`));
  proc.on("message", (msg: ChildMsg) => onChildMessage(msg));
  proc.on("exit", (code) => {
    if (child !== proc) return;
    child = null;
    pump?.stop();
    pump = null;
    lastCapabilities = null;
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("z8l:local-search-down");
    }
    if (stopping) return;
    // Until it is back, the renderer falls back to the existing in-memory search.
    const delay = RESTART_BACKOFF_MS[restarts];
    log(`search process exited (${code})${delay === undefined ? "; giving up for this session" : `; restarting in ${delay} ms`}`);
    if (delay === undefined) return;
    restarts++;
    setTimeout(() => {
      const current = safeAccount();
      if (current && !child) spawn(current);
    }, delay).unref();
  });
  const labels: { id: string; name: string }[] = [];
  proc.postMessage({
    type: "init",
    dbDir: path.join(userDataDir(), "search"),
    modelDir: path.join(userDataDir(), "models", "bge-small-en-v1.5-q8"),
    accountEmail: account,
    labels,
    power: powerMode(),
  });
  attachAllWindows();
  void gmailClient()
    .then((client) => client.listUserLabels())
    .then((list) => child === proc && proc.postMessage({ type: "labels", labels: list.map((l) => ({ id: l.id, name: l.name })) }))
    .catch(() => {});
}

function onChildMessage(msg: ChildMsg): void {
  switch (msg.type) {
    case "log":
      log(msg.message);
      return;
    case "capabilities":
      lastCapabilities = msg;
      return;
    case "ready":
      restarts = 0;
      return;
    case "state":
      if (!pump) {
        pump = new LocalSearchPump({
          gmail: gmailClient,
          post: (out: PumpOut) => child?.postMessage(out),
          knownSha,
          log,
        });
        pump.setPower(powerMode());
        pump.start(msg.values as PumpState);
        void pump.pollHistory();
      } else {
        pump.onWorkerMessage(msg);
      }
      return;
    case "need-threads":
    case "need-attachments":
      pump?.onWorkerMessage(msg);
      return;
  }
}

let deps: LocalSearchDeps | null = null;

function safeAccount(): string | null {
  try {
    return deps?.signedInAccount() ?? null;
  } catch {
    return null;
  }
}

function checkAccount(): void {
  const account = safeAccount();
  if (account === childAccount && (child || !account)) return;
  if (!account) {
    // Signed out: stop fetching. The index file stays until the user deletes it.
    stopChild();
    childAccount = null;
    return;
  }
  stopChild();
  restarts = 0;
  spawn(account);
}

function stopChild(): void {
  pump?.stop();
  pump = null;
  const proc = child;
  child = null;
  if (!proc) return;
  try {
    proc.postMessage({ type: "shutdown" });
  } catch {
    // Already gone.
  }
  setTimeout(() => proc.kill(), 1_000).unref();
}

/** Called once from main.ts after `syncWorker.restore()`. */
export function startLocalSearch(input: LocalSearchDeps): void {
  if (started) return;
  if (!localSearchEnabled({ isPackaged: app.isPackaged, userDataDir: userDataDir() })) return;
  started = true;
  deps = input;
  app.on("browser-window-created", (_event, win) => {
    win.webContents.on("did-finish-load", () => attachWindow(win.webContents));
    win.webContents.once("destroyed", () => windowPorts.delete(win.webContents.id));
  });
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.on("did-finish-load", () => attachWindow(win.webContents));
  }
  powerMonitor.on("on-battery", sendPower);
  powerMonitor.on("on-ac", sendPower);
  powerMonitor.on("thermal-state-change", (details: unknown) => {
    const state = typeof details === "string" ? details : (details as { state?: string })?.state;
    thermal = state ?? "nominal";
    sendPower();
  });
  powerMonitor.on("suspend", () => {
    suspended = true;
    sendPower();
  });
  powerMonitor.on("resume", () => {
    suspended = false;
    sendPower();
  });
  let debounce: ReturnType<typeof setTimeout> | null = null;
  input.onMailboxChange(() => {
    checkAccount();
    if (debounce) return;
    debounce = setTimeout(() => {
      debounce = null;
      void pump?.pollHistory();
    }, MAILBOX_DEBOUNCE_MS);
  });
  setInterval(() => void pump?.pollHistory(), HISTORY_POLL_MS).unref();
  setInterval(checkAccount, ACCOUNT_CHECK_MS).unref();
  app.on("before-quit", () => {
    stopping = true;
    stopChild();
    try {
      mailDb?.close();
    } catch {
      // Closed.
    }
  });
  checkAccount();
}

/** Dev-only diagnostics for the benchmark harness. */
export function localSearchDebug() {
  return { running: Boolean(child), account: childAccount, capabilities: lastCapabilities, pump: pump?.snapshot ?? null, unitsSpent: pump?.unitsSpent ?? 0 };
}

/** Dev-only: kill the search process (graceful-degradation check). */
export function killLocalSearchForTest(): number | undefined {
  const pid = child?.pid;
  if (pid) process.kill(pid, "SIGKILL");
  return pid;
}
