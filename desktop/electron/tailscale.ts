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

export type TailscaleSnapshot = {
  cliFound: boolean;
  backendState: string;
  connected: boolean;
  listening: boolean;
  help: string;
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
  tailnet: null,
  self: null,
  peers: [],
  activeUsers: [],
  typers: [],
});

function isTailscaleIPv4(ip: string): boolean {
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
  const named = extra.map((dir) => path.join(dir, process.platform === "win32" ? "tailscale.exe" : "tailscale"));
  return [
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/usr/local/bin/tailscale",
    "/opt/homebrew/bin/tailscale",
    path.join(home, "Applications/Tailscale.app/Contents/MacOS/Tailscale"),
    "C:\\Program Files\\Tailscale\\tailscale.exe",
    ...named,
    process.platform === "win32" ? "tailscale.exe" : "tailscale",
  ];
}

let resolvedCli: string | null | undefined;

async function findCli(): Promise<string | null> {
  if (resolvedCli !== undefined) return resolvedCli;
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
  resolvedCli = null;
  return null;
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

function helpFor(cliFound: boolean, backendState: string, listening: boolean): string {
  if (!cliFound) {
    return "Install Tailscale and sign in. z8l looks for the Tailscale app or CLI on this machine.";
  }
  if (backendState === "NeedsLogin" || backendState === "NeedsMachineAuth") {
    return "Tailscale is installed but this device is not signed in (or needs approval).";
  }
  if (backendState !== "Running") {
    return `Tailscale is ${backendState === "unknown" ? "not running" : backendState}. Start Tailscale, then keep z8l open.`;
  }
  if (!listening) {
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

export function createTailscalePresence(opts: { onChange: (snapshot: TailscaleSnapshot) => void }) {
  let socket: dgram.Socket | null = null;
  let statusTimer: ReturnType<typeof setInterval> | null = null;
  let helloTimer: ReturnType<typeof setInterval> | null = null;
  let pulseTimer: ReturnType<typeof setInterval> | null = null;
  let burstTimers: ReturnType<typeof setTimeout>[] = [];
  let identity: TailscaleIdentity = { email: "", name: "" };
  let typingIds: string[] = [];
  let typingOn = false;
  let listening = false;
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
    snapshot = {
      cliFound,
      backendState: parsed.backendState,
      connected: cliFound && parsed.backendState === "Running" && Boolean(parsed.self?.ip),
      listening,
      help: helpFor(cliFound, parsed.backendState, listening),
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
    if (!socket || !listening) return;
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

  async function refreshStatus() {
    const cli = await findCli();
    cliFound = Boolean(cli);
    if (!cli) {
      parsed = { backendState: "unknown", tailnet: null, self: null, peers: [] };
      emit();
      return;
    }
    try {
      const { stdout } = await execFileAsync(cli, ["status", "--json"], { timeout: 4000, maxBuffer: 8_000_000 });
      parsed = parseStatus(JSON.parse(stdout));
    } catch {
      parsed = { backendState: "unknown", tailnet: null, self: null, peers: [] };
    }
    emit();
  }

  function bindSocket() {
    if (socket) return;
    const next = dgram.createSocket("udp4");
    next.on("message", onMessage);
    next.on("error", () => {
      listening = false;
      emit();
    });
    next.bind(PRESENCE_PORT, () => {
      listening = true;
      emit();
      announce();
    });
    socket = next;
  }

  return {
    start() {
      bindSocket();
      void refreshStatus();
      statusTimer = setInterval(() => void refreshStatus(), STATUS_EVERY_MS);
      helloTimer = setInterval(() => announce(), HELLO_EVERY_MS);
      pulseTimer = setInterval(() => {
        pulseTyping();
        emit();
      }, TYPING_PULSE_MS);
    },
    stop() {
      if (statusTimer) clearInterval(statusTimer);
      if (helloTimer) clearInterval(helloTimer);
      if (pulseTimer) clearInterval(pulseTimer);
      for (const timer of burstTimers) clearTimeout(timer);
      burstTimers = [];
      statusTimer = helloTimer = pulseTimer = null;
      try {
        socket?.close();
      } catch {
        /* ignore */
      }
      socket = null;
      listening = false;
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
