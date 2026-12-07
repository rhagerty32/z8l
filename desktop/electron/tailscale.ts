import { execFile } from "node:child_process";
import dgram from "node:dgram";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const PRESENCE_PORT = 18781;
const HELLO_EVERY_MS = 2000;
const STATUS_EVERY_MS = 5000;
/** Poll pace once the status check has failed twice in a row, so a missing or wedged CLI is not spawned every 5 s. */
const STATUS_FAILING_EVERY_MS = 30_000;
const STATUS_TIMEOUT_MS = 4000;
/** One failed or timed-out status call keeps the last good status. Two in a row reset it. */
const STATUS_FAILS_BEFORE_RESET = 2;
const NETWORK_WATCH_EVERY_MS = 5000;
const REBIND_MIN_MS = 2000;
const REBIND_MAX_MS = 30_000;
const TYPING_PULSE_MS = 400;
const Z8L_STALE_MS = 16000;
const TYPING_STALE_MS = 1400;
const ACTIVE_WITHIN_MS = 8000;
const MAX_IDS = 24;
const MAX_UDP = 1100;

export type TailscaleIdentity = {
  email: string;
  name: string;
};

export type TailscalePeer = {
  ip: string;
  hostname: string;
  online: boolean;
  loginName: string;
  displayName: string;
  tagged: boolean;
  z8l: boolean;
  z8lEmail: string | null;
  z8lName: string | null;
  z8lSeenAt: number | null;
};

export type TailscaleActiveUser = {
  email: string;
  name: string;
  seenAt: number;
  active: boolean;
};

export type TailscaleTyper = {
  email: string;
  name: string;
  ids: string[];
};

/** timeout: no answer in time. exec: the CLI would not run or exited with an error. parse: output was not Tailscale status JSON.
 *  gui: the macOS app binary started as the menu bar app instead of as a CLI (it needs a TERM variable). daemon: Tailscale's background service is not running. */
export type StatusErrorKind = "timeout" | "exec" | "parse" | "gui" | "daemon";

export type TailscaleSnapshot = {
  cliFound: boolean;
  backendState: string;
  connected: boolean;
  /** z8l's teammate channel is open AND Tailscale is connected. Never true while Tailscale is off. */
  listening: boolean;
  help: string;
  /** False until the first Tailscale status check has finished. */
  checked: boolean;
  /** Why the last status check failed. Null when it did not fail. */
  statusError: StatusErrorKind | null;
  /** Error code from the last failed attempt to open the teammate channel (for example EADDRINUSE). Null when it is open or has not failed. */
  listenError: string | null;
  /** When Tailscale was last seen connected, in ms since the epoch. Null if never in this run. */
  lastConnectedAt: number | null;
  tailnet: string | null;
  self: { hostname: string; ip: string; loginName: string; displayName: string } | null;
  peers: TailscalePeer[];
  activeUsers: TailscaleActiveUser[];
  typers: TailscaleTyper[];
};

type PresencePacket =
  | { v: 1; type: "hello"; email: string; name: string; node: string }
  | { v: 1; type: "hello-ok"; email: string; name: string; node: string }
  | { v: 1; type: "typing"; email: string; name: string; ids: string[]; on: boolean };

type Z8lHit = { email: string; name: string; at: number };
type TypingHit = { email: string; name: string; ids: string[]; at: number };

const emptySnapshot = (): TailscaleSnapshot => ({
  cliFound: false,
  backendState: "unknown",
  connected: false,
  listening: false,
  help: "Checking Tailscale…",
  checked: false,
  statusError: null,
  listenError: null,
  lastConnectedAt: null,
  tailnet: null,
  self: null,
  peers: [],
  activeUsers: [],
  typers: [],
});

export function isTailscaleIPv4(ip: string): boolean {
  const parts = ip.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return parts[0] === 100 && (parts[1] ?? 0) >= 64 && (parts[1] ?? 0) <= 127;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function firstIPv4(ips: unknown): string {
  if (!Array.isArray(ips)) return "";
  for (const ip of ips) {
    if (typeof ip === "string" && isTailscaleIPv4(ip)) return ip;
  }
  return "";
}

function cliCandidates(): string[] {
  const home = os.homedir();
  const extra = process.env.PATH?.split(path.delimiter) ?? [];
  const named = extra.filter(Boolean).map((dir) => path.join(dir, process.platform === "win32" ? "tailscale.exe" : "tailscale"));
  const all = [
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale",
    path.join(home, "Applications/Tailscale.app/Contents/MacOS/Tailscale"),
    "C:\\Program Files\\Tailscale\\tailscale.exe",
    ...named,
    process.platform === "win32" ? "tailscale.exe" : "tailscale",
  ];
  return [...new Set(all)];
}

/** Only a found CLI path is cached. A miss is looked up again on the next poll, so installing or launching Tailscale later is picked up. */
let resolvedCli: string | null = null;

async function findCli(): Promise<string | null> {
  if (resolvedCli) return resolvedCli;
  for (const candidate of cliCandidates()) {
    if (candidate === "tailscale" || candidate === "tailscale.exe") {
      try {
        await execFileAsync(candidate, ["version"], { timeout: 2500 });
        resolvedCli = candidate;
        return candidate;
      } catch {
        continue;
      }
    }
    if (fs.existsSync(candidate)) {
      resolvedCli = candidate;
      return candidate;
    }
  }
  return null;
}

function forgetCli() {
  resolvedCli = null;
}

/** Thrown when Tailscale answered, but not with status JSON, and we know why. */
export class StatusReadError extends Error {
  readonly kind: StatusErrorKind;
  constructor(kind: StatusErrorKind, message: string) {
    super(message);
    this.name = "StatusReadError";
    this.kind = kind;
  }
}

/**
 * Environment for the status call. The macOS Tailscale app binary is both the menu bar app and the CLI, and it decides
 * which one to be from the TERM variable: no TERM means "launched as the app". A Finder-launched app like z8l has no TERM,
 * so the binary tried to start a second menu bar app, printed "The Tailscale GUI failed to start" and exited 0 with no JSON.
 */
export function statusSpawnEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...base, TERM: base.TERM || "xterm-256color" };
}

/** Pull the status JSON out of CLI output. Tolerates warning lines before or after it. Throws StatusReadError or SyntaxError. */
export function parseStatusOutput(stdout: string): unknown {
  const text = (stdout ?? "").replace(/^\uFEFF/, "").trim();
  if (/Tailscale GUI failed to start|Cannot run Tailscale GUI/i.test(text) && !text.includes("{")) {
    throw new StatusReadError("gui", text.split("\n")[0] ?? "Tailscale started as an app instead of answering as a CLI.");
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    const first = text.indexOf("{");
    const last = text.lastIndexOf("}");
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(text.slice(first, last + 1));
      } catch {
        /* fall through to the original error */
      }
    }
    if (/failed to connect to local tailscaled|tailscaled.*(not|n't).*running|is Tailscale running/i.test(text)) {
      throw new StatusReadError("daemon", text.split("\n")[0] ?? "Tailscale is not running.");
    }
    throw err instanceof SyntaxError ? err : new SyntaxError(String(err));
  }
}

export type ExecFn = (
  file: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv },
) => Promise<{ stdout: string; stderr?: string }>;

const STATUS_RETRY_TIMEOUT_MS = 8000;

/** Run `status --json` and return parsed-ready text. One retry on timeout or a spawn failure that is not "file not found", with a longer timeout. */
export async function readTailscaleStatus(
  cli: string,
  exec: ExecFn = execFileAsync as unknown as ExecFn,
  env: NodeJS.ProcessEnv = statusSpawnEnv(),
): Promise<string> {
  let lastErr: unknown;
  for (const timeout of [STATUS_TIMEOUT_MS, STATUS_RETRY_TIMEOUT_MS]) {
    try {
      const { stdout } = await exec(cli, ["status", "--json"], { timeout, maxBuffer: 8_000_000, env });
      parseStatusOutput(stdout); // validate here so a bad answer is retried once and carries its kind
      return stdout;
    } catch (err) {
      lastErr = err;
      const code = errorCode(err);
      if (code === "ENOENT" || code === "EACCES") break;
      const stderr = asString(asRecord(err)?.stderr);
      if (stderr && /failed to connect to local tailscaled|is Tailscale running/i.test(stderr)) {
        throw new StatusReadError("daemon", stderr.trim().split("\n")[0] ?? "Tailscale is not running.");
      }
    }
  }
  throw lastErr;
}

async function runTailscaleStatus(cli: string): Promise<string> {
  return readTailscaleStatus(cli);
}

export const TAILSCALE_DOWNLOAD_URL = "https://tailscale.com/download";

/** Open the Tailscale app. macOS launches it; anywhere else (or if it will not launch) the download page opens instead. */
export async function openTailscaleApp(
  deps: {
    platform?: NodeJS.Platform;
    run?: (file: string, args: string[]) => Promise<unknown>;
    openExternal: (url: string) => unknown;
  },
): Promise<"opened" | "download"> {
  const platform = deps.platform ?? process.platform;
  const run = deps.run ?? ((file: string, args: string[]) => execFileAsync(file, args, { timeout: 5000 }));
  if (platform === "darwin") {
    try {
      await run("open", ["-a", "Tailscale"]);
      return "opened";
    } catch {
      /* not installed or would not launch: fall through to the download page */
    }
  }
  await deps.openExternal(TAILSCALE_DOWNLOAD_URL);
  return "download";
}

/** Cheap fingerprint of the Mac's network interfaces and addresses. A change means Wi-Fi, VPN or Tailscale moved. */
export function networkFingerprint(): string {
  const parts: string[] = [];
  const all = os.networkInterfaces();
  for (const name of Object.keys(all).sort()) {
    for (const addr of all[name] ?? []) {
      if (addr.internal || addr.family !== "IPv4") continue;
      parts.push(`${name}=${addr.address}`);
    }
  }
  return parts.join("|");
}

type ParsedStatus = {
  backendState: string;
  tailnet: string | null;
  self: TailscaleSnapshot["self"];
  peers: Omit<TailscalePeer, "z8l" | "z8lEmail" | "z8lName" | "z8lSeenAt">[];
};

function isTaggedNode(peer: Record<string, unknown>, user: Record<string, unknown> | null): boolean {
  const tags = peer.Tags;
  if (Array.isArray(tags) && tags.some((tag) => typeof tag === "string" && tag.startsWith("tag:"))) return true;
  const login = asString(user?.LoginName).toLowerCase();
  const display = asString(user?.DisplayName).toLowerCase();
  return login === "tagged-devices" || display === "tagged devices";
}

function parseStatus(raw: unknown): ParsedStatus {
  const root = asRecord(raw) ?? {};
  const selfNode = asRecord(root.Self) ?? {};
  const users = asRecord(root.User) ?? {};
  const tailnetObj = asRecord(root.CurrentTailnet);
  const selfUser = asRecord(users[String(selfNode.UserID ?? "")]);
  const selfIp = firstIPv4(selfNode.TailscaleIPs) || firstIPv4(root.TailscaleIPs);
  const peers: ParsedStatus["peers"] = [];
  const peerMap = asRecord(root.Peer) ?? {};
  for (const node of Object.values(peerMap)) {
    const peer = asRecord(node);
    if (!peer) continue;
    const ip = firstIPv4(peer.TailscaleIPs);
    if (!ip) continue;
    const user = asRecord(users[String(peer.UserID ?? "")]);
    peers.push({
      ip,
      hostname: asString(peer.HostName) || asString(peer.DNSName).replace(/\.$/, ""),
      online: peer.Online === true,
      loginName: asString(user?.LoginName),
      displayName: asString(user?.DisplayName) || asString(peer.HostName),
      tagged: isTaggedNode(peer, user),
    });
  }
  peers.sort((a, b) => a.displayName.localeCompare(b.displayName) || a.hostname.localeCompare(b.hostname));
  return {
    backendState: asString(root.BackendState) || "unknown",
    tailnet: asString(tailnetObj?.Name) || null,
    self: selfIp
      ? {
          hostname: asString(selfNode.HostName) || os.hostname(),
          ip: selfIp,
          loginName: asString(selfUser?.LoginName),
          displayName: asString(selfUser?.DisplayName) || asString(selfNode.HostName),
        }
      : null,
    peers,
  };
}

function errorCode(err: unknown): string {
  const rec = asRecord(err);
  const code = rec?.code;
  return typeof code === "string" && code ? code : "";
}

/** Short, plain reason a bind failed, for the existing Tailscale note. */
export function describeBindError(code: string): string {
  if (code === "EADDRINUSE") {
    return `Another app, most likely a second copy of z8l, is already using the Teammates port (${PRESENCE_PORT}). Quit the other copy. z8l keeps retrying and will connect on its own.`;
  }
  if (code === "EACCES" || code === "EPERM") {
    return `The system would not let z8l listen on the Teammates port (${PRESENCE_PORT}). Check that z8l is allowed to accept incoming connections in the macOS firewall. z8l keeps retrying.`;
  }
  if (code === "ENETDOWN" || code === "ENETUNREACH" || code === "EADDRNOTAVAIL") {
    return `The network was not ready for z8l to listen on the Teammates port (${PRESENCE_PORT}). z8l keeps retrying and will connect on its own.`;
  }
  return `z8l could not listen for other apps on the tailnet${code ? ` (${code})` : ""}. z8l keeps retrying.`;
}

/** Why `tailscale status --json` failed: it timed out, the CLI would not run or exited with an error, or its output was not JSON. */
export function statusFailureKind(err: unknown): StatusErrorKind {
  const rec = asRecord(err);
  if (err instanceof StatusReadError) return err.kind;
  if (rec?.killed === true || errorCode(err) === "ETIMEDOUT") return "timeout";
  if (err instanceof SyntaxError) return "parse";
  return "exec";
}

/** Short, plain reason `tailscale status` failed, for the help note. */
export function describeStatusError(err: unknown): string {
  const rec = asRecord(err);
  const code = errorCode(err);
  const kind = statusFailureKind(err);
  if (kind === "timeout") return `Tailscale did not answer within ${STATUS_TIMEOUT_MS / 1000} seconds.`;
  if (kind === "gui") return "Tailscale opened as its menu bar app instead of answering z8l's status check.";
  if (kind === "daemon") return "Tailscale's background service is not running.";
  if (code === "ENOENT" || code === "EACCES") return "z8l could not run the Tailscale app or CLI that it found.";
  if (kind === "parse") return "Tailscale gave z8l a status z8l could not read.";
  const stderr = asString(rec?.stderr).trim().split("\n")[0]?.trim().slice(0, 140) ?? "";
  if (stderr) return `Tailscale said: ${stderr}`;
  return "Tailscale's status check failed.";
}

function helpFor(
  cliFound: boolean,
  backendState: string,
  listening: boolean,
  bindError: string | null = null,
  statusError: string | null = null,
): string {
  if (!cliFound) {
    return "Install Tailscale and sign in. z8l looks for the Tailscale app or CLI on this machine.";
  }
  if (backendState === "NeedsLogin" || backendState === "NeedsMachineAuth") {
    return "Tailscale is installed but this device is not signed in (or needs approval).";
  }
  if (backendState !== "Running") {
    if (backendState === "unknown" && statusError) {
      return `z8l could not read Tailscale's status. ${statusError} z8l keeps checking.`;
    }
    return `Tailscale is ${backendState === "unknown" ? "not running" : backendState}. Start Tailscale, then keep z8l open.`;
  }
  if (!listening) {
    if (bindError !== null) return `Tailscale is up, but z8l could not listen for other apps on the tailnet. ${describeBindError(bindError)}`;
    return "Tailscale is up, but z8l could not listen for other apps on the tailnet.";
  }
  return "Connected. Other z8l apps on this tailnet show up below while they are open.";
}

function decodePacket(buf: Buffer): PresencePacket | null {
  try {
    const parsed = JSON.parse(buf.toString("utf8")) as PresencePacket;
    if (!parsed || parsed.v !== 1) return null;
    if (parsed.type !== "hello" && parsed.type !== "hello-ok" && parsed.type !== "typing") return null;
    if (typeof parsed.email !== "string" || typeof parsed.name !== "string") return null;
    if (parsed.type === "typing") {
      if (!Array.isArray(parsed.ids) || typeof parsed.on !== "boolean") return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function clipIds(ids: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    if (typeof raw !== "string") continue;
    const id = raw.trim().replace(/^<|>$/g, "").trim().slice(0, 180);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_IDS) break;
  }
  return out;
}

/** Test seams. Production uses the defaults. */
export type TailscaleDeps = {
  port?: number;
  createSocket?: () => dgram.Socket;
  findCli?: () => Promise<string | null>;
  runStatus?: (cli: string) => Promise<string>;
  networkFingerprint?: () => string;
  statusEveryMs?: number;
  statusFailingEveryMs?: number;
  networkWatchEveryMs?: number;
  rebindMinMs?: number;
  rebindMaxMs?: number;
};

export function createTailscalePresence(opts: { onChange: (snapshot: TailscaleSnapshot) => void }, deps: TailscaleDeps = {}) {
  const port = deps.port ?? PRESENCE_PORT;
  const makeSocket = deps.createSocket ?? (() => dgram.createSocket("udp4"));
  const lookupCli = deps.findCli ?? findCli;
  const runStatus = deps.runStatus ?? runTailscaleStatus;
  const readNetwork = deps.networkFingerprint ?? networkFingerprint;
  const statusEveryMs = deps.statusEveryMs ?? STATUS_EVERY_MS;
  const statusFailingEveryMs = deps.statusFailingEveryMs ?? STATUS_FAILING_EVERY_MS;
  const networkWatchEveryMs = deps.networkWatchEveryMs ?? NETWORK_WATCH_EVERY_MS;
  const rebindMinMs = deps.rebindMinMs ?? REBIND_MIN_MS;
  const rebindMaxMs = deps.rebindMaxMs ?? REBIND_MAX_MS;

  let socket: dgram.Socket | null = null;
  let running = false;
  let bindError: string | null = null;
  let rebindTimer: ReturnType<typeof setTimeout> | null = null;
  let rebindAttempt = 0;
  let statusFailures = 0;
  let readStatusBefore = false;
  let statusError: string | null = null;
  let statusInFlight = false;
  let statusRerun = false;
  let networkPrint = "";
  let networkTimer: ReturnType<typeof setInterval> | null = null;
  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  let helloTimer: ReturnType<typeof setInterval> | null = null;
  let pulseTimer: ReturnType<typeof setInterval> | null = null;
  let burstTimers: ReturnType<typeof setTimeout>[] = [];
  let identity: TailscaleIdentity = { email: "", name: "" };
  let typingIds: string[] = [];
  let typingOn = false;
  let bound = false;
  let checked = false;
  let lastConnectedAt: number | null = null;
  let statusKind: StatusErrorKind | null = null;
  let cliFound = false;
  let parsed: ParsedStatus = { backendState: "unknown", tailnet: null, self: null, peers: [] };
  const z8l = new Map<string, Z8lHit>();
  const typers = new Map<string, TypingHit>();
  let snapshot = emptySnapshot();

  function selfEmail(): string {
    return identity.email.trim().toLowerCase();
  }

  function liveIdentity(): TailscaleIdentity {
    const email = identity.email.trim() || parsed.self?.loginName || "";
    const name = identity.name.trim() || parsed.self?.displayName || email;
    return { email, name };
  }

  function emit() {
    const now = Date.now();
    for (const [ip, hit] of z8l) {
      if (now - hit.at > Z8L_STALE_MS) z8l.delete(ip);
    }
    for (const [key, hit] of typers) {
      if (now - hit.at > TYPING_STALE_MS) typers.delete(key);
    }
    const peers: TailscalePeer[] = parsed.peers.map((peer) => {
      const hit = z8l.get(peer.ip);
      return {
        ...peer,
        z8l: Boolean(hit),
        z8lEmail: hit?.email ?? null,
        z8lName: hit?.name ?? null,
        z8lSeenAt: hit?.at ?? null,
      };
    });
    const byEmail = new Map<string, TailscaleActiveUser>();
    for (const hit of z8l.values()) {
      const email = hit.email.trim().toLowerCase();
      if (!email || email === selfEmail()) continue;
      const prev = byEmail.get(email);
      if (prev && prev.seenAt >= hit.at) continue;
      byEmail.set(email, {
        email: hit.email.trim(),
        name: hit.name.trim() || hit.email.trim(),
        seenAt: hit.at,
        active: now - hit.at <= ACTIVE_WITHIN_MS,
      });
    }
    const typerByEmail = new Map<string, TailscaleTyper>();
    for (const hit of typers.values()) {
      const email = hit.email.trim().toLowerCase();
      if (!email) continue;
      const prev = typerByEmail.get(email);
      const ids = clipIds([...(prev?.ids ?? []), ...hit.ids]);
      typerByEmail.set(email, { email: hit.email.trim(), name: hit.name.trim() || hit.email.trim(), ids });
    }
    const connected = cliFound && parsed.backendState === "Running" && Boolean(parsed.self?.ip);
    if (connected) lastConnectedAt = now;
    snapshot = {
      cliFound,
      backendState: parsed.backendState,
      connected,
      // The socket can be bound while Tailscale is off. That is not "listening on the tailnet".
      listening: bound && connected,
      help: helpFor(cliFound, parsed.backendState, bound, bindError, statusError),
      checked,
      statusError: statusKind,
      listenError: bound ? null : bindError,
      lastConnectedAt,
      tailnet: parsed.tailnet,
      self: parsed.self,
      peers,
      activeUsers: [...byEmail.values()].sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        return b.seenAt - a.seenAt || a.name.localeCompare(b.name);
      }),
      typers: [...typerByEmail.values()],
    };
    opts.onChange(snapshot);
  }

  function send(ip: string, packet: PresencePacket) {
    if (!socket || !bound) return;
    if (!isTailscaleIPv4(ip) || ip === parsed.self?.ip) return;
    let payload: PresencePacket = packet;
    let body = Buffer.from(JSON.stringify(payload), "utf8");
    if (payload.type === "typing") {
      while (body.length > MAX_UDP && payload.ids.length > 1) {
        const keepGmail = payload.ids[0]?.startsWith("g:");
        const ids: string[] = keepGmail ? payload.ids.slice(0, -1) : payload.ids.slice(1);
        payload = { ...payload, ids };
        body = Buffer.from(JSON.stringify(payload), "utf8");
      }
    }
    if (body.length > MAX_UDP) return;
    socket.send(body, PRESENCE_PORT, ip, () => {
      /* ignore send errors — peer may not run z8l */
    });
  }

  function fanout(packet: PresencePacket) {
    const ips = new Set<string>();
    for (const ip of z8l.keys()) ips.add(ip);
    for (const peer of parsed.peers) {
      if (peer.online) ips.add(peer.ip);
    }
    for (const ip of ips) send(ip, packet);
  }

  function announce(toIp?: string) {
    const me = liveIdentity();
    const packet: PresencePacket = {
      v: 1,
      type: "hello",
      email: me.email,
      name: me.name,
      node: parsed.self?.hostname || os.hostname(),
    };
    if (toIp) {
      send(toIp, packet);
      return;
    }
    fanout(packet);
  }

  function typingPacket(on: boolean): PresencePacket {
    const me = liveIdentity();
    return { v: 1, type: "typing", email: me.email, name: me.name, ids: typingIds, on };
  }

  function pulseTyping() {
    if (!typingOn || typingIds.length === 0) return;
    fanout(typingPacket(true));
  }

  function burstTyping() {
    pulseTyping();
    for (const timer of burstTimers) clearTimeout(timer);
    burstTimers = [16, 50, 120].map((ms) => setTimeout(() => pulseTyping(), ms));
  }

  function rememberZ8l(ip: string, email: string, name: string) {
    const normalized = email.trim().toLowerCase();
    if (normalized && normalized === selfEmail()) return;
    z8l.set(ip, {
      email: email.trim(),
      name: name.trim() || email.trim(),
      at: Date.now(),
    });
    emit();
  }

  function onMessage(buf: Buffer, rinfo: dgram.RemoteInfo) {
    if (!isTailscaleIPv4(rinfo.address)) return;
    if (rinfo.address === parsed.self?.ip) return;
    const packet = decodePacket(buf);
    if (!packet) return;
    if (packet.type === "hello" || packet.type === "hello-ok") {
      rememberZ8l(rinfo.address, packet.email, packet.name);
      if (packet.type === "hello") {
        const me = liveIdentity();
        send(rinfo.address, {
          v: 1,
          type: "hello-ok",
          email: me.email,
          name: me.name,
          node: parsed.self?.hostname || os.hostname(),
        });
      }
      return;
    }
    const email = packet.email.trim().toLowerCase();
    if (!email || email === selfEmail()) return;
    rememberZ8l(rinfo.address, packet.email, packet.name);
    const key = `${rinfo.address}:${email}`;
    if (!packet.on) {
      typers.delete(key);
      emit();
      return;
    }
    typers.set(key, {
      email: packet.email.trim(),
      name: packet.name.trim() || packet.email.trim(),
      ids: clipIds(packet.ids),
      at: Date.now(),
    });
    emit();
  }

  const UNKNOWN_STATUS: ParsedStatus = { backendState: "unknown", tailnet: null, self: null, peers: [] };

  function scheduleStatus() {
    if (!running) return;
    if (statusTimer) clearTimeout(statusTimer);
    const failing = statusFailures >= STATUS_FAILS_BEFORE_RESET || !cliFound;
    statusTimer = setTimeout(() => void refreshStatus(), failing ? statusFailingEveryMs : statusEveryMs);
  }

  /** Check Tailscale now. A check already running is followed by one more, so a wake or network change is never lost. */
  async function refreshStatus() {
    if (!running) return;
    if (statusInFlight) {
      statusRerun = true;
      return;
    }
    statusInFlight = true;
    try {
      do {
        statusRerun = false;
        await checkStatusOnce();
      } while (statusRerun && running);
    } finally {
      statusInFlight = false;
    }
    scheduleStatus();
  }

  async function checkStatusOnce() {
    const before = parsed;
    let cli: string | null = null;
    try {
      cli = await lookupCli();
    } catch {
      cli = null;
    }
    cliFound = Boolean(cli);
    checked = true;
    if (!cli) {
      statusFailures = 0;
      statusError = null;
      statusKind = null;
      parsed = UNKNOWN_STATUS;
      emit();
      return;
    }
    try {
      parsed = parseStatus(parseStatusOutput(await runStatus(cli)));
      statusFailures = 0;
      statusError = null;
      statusKind = null;
    } catch (err) {
      statusFailures += 1;
      statusError = describeStatusError(err);
      statusKind = statusFailureKind(err);
      const code = errorCode(err);
      if (code === "ENOENT") forgetCli();
      // One bad call (busy app, sleep, 4 s timeout) keeps the last good status. Two in a row reset it.
      if (statusFailures >= STATUS_FAILS_BEFORE_RESET) parsed = UNKNOWN_STATUS;
    }
    if (statusFailures === 0) {
      if (readStatusBefore && sawTailscaleMove(before, parsed)) restartSocket();
      readStatusBefore = true;
    }
    emit();
  }

  /** Tailscale came up, or this device's tailnet address changed. The old socket may be bound to a dead interface. */
  function sawTailscaleMove(before: ParsedStatus, after: ParsedStatus): boolean {
    if (after.backendState === "Running" && before.backendState !== "Running") return true;
    const beforeIp = before.self?.ip ?? "";
    const afterIp = after.self?.ip ?? "";
    return Boolean(beforeIp) && Boolean(afterIp) && beforeIp !== afterIp;
  }

  function clearRebindTimer() {
    if (rebindTimer) clearTimeout(rebindTimer);
    rebindTimer = null;
  }

  function closeSocket() {
    const old = socket;
    socket = null;
    bound = false;
    if (!old) return;
    old.removeAllListeners("message");
    // A late error from a socket we already dropped must not crash the main process.
    old.on("error", () => {});
    try {
      old.close();
    } catch {
      /* ignore */
    }
  }

  function scheduleRebind() {
    if (!running || rebindTimer) return;
    const delay = Math.min(rebindMaxMs, rebindMinMs * 2 ** rebindAttempt);
    rebindAttempt += 1;
    rebindTimer = setTimeout(() => {
      rebindTimer = null;
      bindSocket();
    }, delay);
  }

  function bindSocket() {
    if (!running || socket) return;
    let next: dgram.Socket;
    try {
      next = makeSocket();
    } catch (err) {
      bindError = errorCode(err);
      emit();
      scheduleRebind();
      return;
    }
    socket = next;
    const dropped = (err: unknown) => {
      if (socket !== next) return;
      bindError = errorCode(err);
      closeSocket();
      emit();
      scheduleRebind();
    };
    next.on("message", onMessage);
    next.on("error", dropped);
    next.on("close", () => dropped(null));
    try {
      next.bind(port, () => {
        if (socket !== next) return;
        bound = true;
        bindError = null;
        rebindAttempt = 0;
        emit();
        announce();
      });
    } catch (err) {
      dropped(err);
    }
  }

  /** Drop the socket and bind a fresh one right away: used on wake, network change and Tailscale address change. */
  function restartSocket() {
    if (!running) return;
    clearRebindTimer();
    rebindAttempt = 0;
    closeSocket();
    bindSocket();
  }

  function watchNetwork() {
    let next = "";
    try {
      next = readNetwork();
    } catch {
      return;
    }
    if (next === networkPrint) return;
    const first = networkPrint === "";
    networkPrint = next;
    if (first) return;
    kick();
  }

  /** Something about the network changed (or the Mac woke): recheck Tailscale and rebind the listener now. */
  function kick() {
    if (!running) return;
    statusFailures = 0;
    restartSocket();
    void refreshStatus();
  }

  return {
    start() {
      if (running) return;
      running = true;
      try {
        networkPrint = readNetwork();
      } catch {
        networkPrint = "";
      }
      bindSocket();
      void refreshStatus();
      networkTimer = setInterval(() => watchNetwork(), networkWatchEveryMs);
      helloTimer = setInterval(() => announce(), HELLO_EVERY_MS);
      pulseTimer = setInterval(() => {
        pulseTyping();
        emit();
      }, TYPING_PULSE_MS);
    },
    /** Call after the Mac wakes from sleep or the network changes. */
    restart() {
      kick();
    },
    stop() {
      running = false;
      if (statusTimer) clearTimeout(statusTimer);
      if (networkTimer) clearInterval(networkTimer);
      if (helloTimer) clearInterval(helloTimer);
      if (pulseTimer) clearInterval(pulseTimer);
      clearRebindTimer();
      for (const timer of burstTimers) clearTimeout(timer);
      burstTimers = [];
      statusTimer = networkTimer = helloTimer = pulseTimer = null;
      closeSocket();
      rebindAttempt = 0;
    },
    snapshot() {
      return snapshot;
    },
    setIdentity(next: TailscaleIdentity) {
      identity = {
        email: typeof next.email === "string" ? next.email : "",
        name: typeof next.name === "string" ? next.name : "",
      };
      announce();
      emit();
    },
    setTyping(ids: string[], on: boolean) {
      const nextIds = clipIds(ids);
      const nextOn = on && nextIds.length > 0;
      const changed = nextOn !== typingOn || nextIds.join("\n") !== typingIds.join("\n");
      typingIds = nextIds;
      typingOn = nextOn;
      if (!nextOn) {
        fanout(typingPacket(false));
      } else if (changed) {
        burstTyping();
      }
    },
  };
}
