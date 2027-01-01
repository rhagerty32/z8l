/**
 * Main-process side of local hybrid search (plan §2, §7.1). Spawns the "z8l-search" utility
 * process, gives every window its own MessagePort to it, runs the Gmail pump at background
 * priority, and forwards power state. Main never parses or ranks anything. With the flag off the
 * process is not spawned and z8l searches the way it did before. Settings can turn that on later.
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
import {
  largerSearchModelEnabled,
  localSearchEnabled,
  localSearchStatus,
  searchModelDirName,
  writeLargerSearchModel,
  writeLocalSearchEnabled,
  type LocalSearchPref,
} from "./localSearchFlag.js";
import { searchExitAction } from "./localSearchRestart.js";
import { LocalSearchPump, type LocalCorpus, type PowerMode, type PumpIn, type PumpOut, type PumpState, type StoredSearchThread } from "./localSearchPump.js";
import type { Conversation, Message } from "./types.js";
import { pruneSearchIndexFile, registerSearchPruner, searchIndexFile } from "./storagePrune.js";

export type LocalSearchDeps = {
  onMailboxChange: (listener: () => void) => () => void;
  signedInAccount: () => string | null;
};

type ChildMsg =
  | (PumpIn & { type: "need-threads" | "need-attachments" | "state" })
  | { type: "ready" }
  | { type: "log"; message: string }
  | { type: "capabilities"; fts: boolean; semantic: boolean; recentPassComplete: boolean; backfillDone: boolean; threadsIndexed: number; threadsGoal: number; chunksEmbedded: number; chunksTotal: number };

const RESTART_BACKOFF_MS = [1_000, 5_000, 30_000];
const HISTORY_POLL_MS = 2 * 60_000;
const MAILBOX_DEBOUNCE_MS = 5_000;
const ACCOUNT_CHECK_MS = 30_000;

let started = false;
/** The saved preference (and env override) currently allow the search process. */
let allowed = false;
let child: UtilityProcess | null = null;
let childAccount: string | null = null;
/** The model choice the running child was spawned with. Null when no child is running. */
let childLargerModel: boolean | null = null;
/** A model switch is waiting for this specific child to exit before spawning its replacement. */
let restartAfterExitFor: UtilityProcess | null = null;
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
    const db = mailDatabase();
    if (!db) return null;
    const row = db.prepare("SELECT sha256 FROM attachment_hashes WHERE gmail_message_id = ? AND part_key = ?").get(gmailMessageId, partKey) as
      | { sha256: string }
      | undefined;
    return row?.sha256 ?? null;
  } catch {
    return null;
  }
}

function mailDatabase(): DatabaseSync | null {
  if (!mailDb) {
    const file = mailDbPath();
    if (!fs.existsSync(file)) return null;
    mailDb = new DatabaseSync(file, { readOnly: true });
  }
  return mailDb;
}

type CorpusCache = { total: number; ids: string[]; byGmail: Map<string, string> };
let corpusCache: CorpusCache | null = null;

const BOX_LABEL: Record<string, string> = { inbox: "INBOX", sent: "SENT", trash: "TRASH", spam: "SPAM", drafts: "DRAFT" };
const TAB_LABEL: Record<string, string> = {
  social: "CATEGORY_SOCIAL",
  promotions: "CATEGORY_PROMOTIONS",
  updates: "CATEGORY_UPDATES",
  forums: "CATEGORY_FORUMS",
};

/** Conversations already stored. Cheap enough to poll while sync is still saving mail. */
function countStoredThreads(): number | null {
  const db = mailDatabase();
  if (!db) return null;
  try {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM conversations`).get() as { n: number | bigint };
    return Number(row.n);
  } catch {
    return null;
  }
}

/** Conversations in mail.sqlite, and the Gmail thread id for each one that has one. */
function readCorpus(): CorpusCache | null {
  const db = mailDatabase();
  if (!db) return null;
  try {
    const total = countStoredThreads();
    if (total == null) return null;
    const rows = db.prepare(`SELECT id, json_extract(json, '$.gmailThreadID') AS gmailThreadID FROM conversations`).all() as {
      id: string;
      gmailThreadID: string | null;
    }[];
    const byGmail = new Map<string, string>();
    for (const row of rows) {
      const gmailThreadID = row.gmailThreadID ?? "";
      if (gmailThreadID && !byGmail.has(gmailThreadID)) byGmail.set(gmailThreadID, row.id);
    }
    return { total, ids: [...byGmail.keys()].sort(), byGmail };
  } catch {
    return null;
  }
}

function cachedCorpus(): CorpusCache | null {
  const total = countStoredThreads();
  if (total == null) return null;
  if (!corpusCache || corpusCache.total !== total) {
    const next = readCorpus();
    if (!next) return null;
    corpusCache = next;
  }
  return corpusCache;
}

function localCorpus(): LocalCorpus | null {
  const corpus = cachedCorpus();
  if (!corpus) return null;
  return { total: corpus.total, ids: corpus.ids };
}

function loadStored(gmailThreadIds: string[]): StoredSearchThread[] {
  const db = mailDatabase();
  const known = cachedCorpus();
  if (!db || !known) return [];
  const convStmt = db.prepare(`SELECT json FROM conversations WHERE id = ?`);
  const msgStmt = db.prepare(`SELECT json FROM messages WHERE conversation_id = ? ORDER BY pos, id`);
  const out: StoredSearchThread[] = [];
  for (const gmailThreadId of gmailThreadIds) {
    const conversationId = known.byGmail.get(gmailThreadId);
    if (!conversationId) continue;
    const row = convStmt.get(conversationId) as { json: string } | undefined;
    if (!row) continue;
    let conv: Conversation;
    try {
      conv = JSON.parse(row.json) as Conversation;
    } catch {
      continue;
    }
    const messages = (msgStmt.all(conversationId) as { json: string }[])
      .map((item) => {
        try {
          return JSON.parse(item.json) as Message;
        } catch {
          return null;
        }
      })
      .filter((item): item is Message => item !== null);
    const labelIds = new Set<string>(conv.userLabelIDs ?? []);
    const box = BOX_LABEL[conv.mailbox];
    if (box) labelIds.add(box);
    const tab = conv.inboxTab ? TAB_LABEL[conv.inboxTab] : undefined;
    if (tab) labelIds.add(tab);
    if (conv.unread || messages.some((message) => message.unread)) labelIds.add("UNREAD");
    out.push({
      gmailThreadId,
      conversationId: conv.id,
      subject: conv.subject ?? "",
      labelIds: [...labelIds],
      messages: messages.map((message) => ({
        gmailMessageId: message.gmailMessageID ?? "",
        from: message.from ?? "",
        fromName: message.fromName ?? "",
        sentAt: message.sentAt ?? "",
        body: message.body ?? "",
        quotedBody: message.quotedBody ?? "",
        recipients: message.recipientEmails ?? [],
        draft: Boolean(message.isDraft),
        scheduled: Boolean(message.scheduledAt),
        unread: Boolean(message.unread),
        automated: Boolean(message.unsubscribe),
        rfcMessageId: message.rfcMessageID ?? "",
        reactionTo: message.reaction?.emoji ? (message.reaction.to ?? "") : "",
        attachments: (message.attachments ?? []).map((file) => ({
          filename: file.filename ?? "",
          byteCount: file.byteCount ?? 0,
          mimeType: file.mimeType ?? "",
          attachmentId: file.gmailAttachmentID ?? "",
          partId: file.partId ?? "",
        })),
      })),
    });
  }
  return out;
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
  if (stopping || !allowed) return;
  childAccount = account;
  childLargerModel = largerSearchModelEnabled({ userDataDir: userDataDir() });
  const proc = utilityProcess.fork(searchHostPath(), [], { serviceName: "z8l-search", stdio: "pipe" });
  child = proc;
  proc.stdout?.on("data", (chunk: Buffer) => process.stdout.write(`[z8l-search] ${chunk}`));
  proc.stderr?.on("data", (chunk: Buffer) => process.stderr.write(`[z8l-search] ${chunk}`));
  proc.on("message", (msg: ChildMsg) => onChildMessage(msg));
  proc.on("exit", (code) => {
    // Only the specific process a model switch is replacing may trigger
    // the replacement spawn. A stale process exiting first (stopped for
    // an account change, say) must not spawn a second indexer while the
    // switch target is still alive.
    const action = searchExitAction({ exited: proc, current: child, restartAfterExitFor });
    if (action === "ignore" || action === "already-replaced") {
      if (action === "already-replaced") restartAfterExitFor = null;
      return;
    }
    if (action === "spawn-replacement") restartAfterExitFor = null;
    child = null;
    childLargerModel = null;
    pump?.stop();
    pump = null;
    lastCapabilities = null;
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("z8l:local-search-down");
    }
    if (stopping || !allowed) return;
    if (action === "spawn-replacement") {
      // Model switch: the old indexer is gone, so the replacement can take the index safely.
      const current = safeAccount();
      if (current && !child) spawn(current);
      return;
    }
    // Until it is back, the renderer falls back to the existing in-memory search.
    const delay = RESTART_BACKOFF_MS[restarts];
    log(`search process exited (${code})${delay === undefined ? "; giving up for this session" : `; restarting in ${delay} ms`}`);
    if (delay === undefined) return;
    restarts++;
    setTimeout(() => {
      if (!allowed) return;
      const current = safeAccount();
      if (current && !child) spawn(current);
    }, delay).unref();
  });
  const labels: { id: string; name: string }[] = [];
  proc.postMessage({
    type: "init",
    dbDir: path.join(userDataDir(), "search"),
    modelDir: path.join(userDataDir(), "models", searchModelDirName(childLargerModel === true)),
    accountEmail: account,
    labels,
    power: powerMode(),
    largerSearchModel: childLargerModel === true,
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
          localCorpus,
          loadStored,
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

function tellSearchDown(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("z8l:local-search-down");
  }
}

function checkAccount(): void {
  if (!allowed || restartAfterExitFor) return;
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

/** Called once from main.ts after `syncWorker.restore()`. Wires listeners even when search is off, so Settings can start it. */
/**
 * Storage-threshold prune (issue #138): while the indexer runs it stays
 * the index's only writer, so prune requests go to it as messages. When
 * it is not running (search off), prune the file directly.
 */
registerSearchPruner((accountEmail, gmailThreadIds) => {
  if (child && childAccount?.toLowerCase() === accountEmail.trim().toLowerCase()) {
    child.postMessage({ type: "prune-threads", gmailThreadIds });
    return;
  }
  if (!child) pruneSearchIndexFile(searchIndexFile(userDataDir(), accountEmail), gmailThreadIds);
});

export function startLocalSearch(input: LocalSearchDeps): void {
  if (started) return;
  started = true;
  deps = input;
  allowed = localSearchEnabled({ userDataDir: userDataDir() });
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
      corpusCache = null;
      const onDevice = countStoredThreads();
      if (onDevice != null) pump?.noteLocalCount(onDevice);
      void pump?.pollHistory();
    }, MAILBOX_DEBOUNCE_MS);
  });
  setInterval(() => void pump?.pollHistory(), HISTORY_POLL_MS).unref();
  // The tooltip's "of N" is the mailbox on disk. Mailbox changes recount via
  // the debounced handler above; this 30s tick (which already wakes main for
  // the account check) is the backstop. A dedicated 500ms COUNT(*) poll here
  // cost two wakeups a second forever for a denominator that only moves when
  // sync saves mail.
  setInterval(() => {
    checkAccount();
    const total = countStoredThreads();
    if (total != null) pump?.noteLocalCount(total);
  }, ACCOUNT_CHECK_MS).unref();
  app.on("before-quit", () => {
    stopping = true;
    stopChild();
    try {
      mailDb?.close();
    } catch {
      // Closed.
    }
  });
  if (allowed) checkAccount();
}

/** Settings toggle. Writes `local-search.json` and starts or stops the search process. */
export function applyLocalSearchEnabled(on: boolean): LocalSearchPref {
  writeLocalSearchEnabled(userDataDir(), on);
  const status = localSearchStatus({ userDataDir: userDataDir() });
  allowed = status.enabled;
  if (!started) return status;
  if (!allowed) {
    stopChild();
    childAccount = null;
    tellSearchDown();
    return status;
  }
  restarts = 0;
  checkAccount();
  return status;
}

export function currentLocalSearchPref(): LocalSearchPref {
  return localSearchStatus({ userDataDir: userDataDir() });
}

/**
 * Labs › Larger search model, published from the renderer's appPrefs. Persists the choice and,
 * when it actually changes, restarts just the search process: the new indexer drops vectors from
 * the other model and re-embeds in the background while search stays exact-only. No app restart.
 */
export function applyLargerSearchModel(on: boolean): void {
  writeLargerSearchModel(userDataDir(), on);
  // A switch is already restarting the child; it spawns with the value just written.
  if (!started || !allowed || stopping || restartAfterExitFor) return;
  if (!child) {
    checkAccount();
    return;
  }
  if (childLargerModel === on) return;
  restartAfterExitFor = child;
  restarts = 0;
  stopChild();
  tellSearchDown();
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
