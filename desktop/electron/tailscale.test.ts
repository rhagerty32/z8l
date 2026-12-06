import assert from "node:assert/strict";
import dgram from "node:dgram";
import test from "node:test";
import {
  createTailscalePresence,
  describeBindError,
  describeStatusError,
  isTailscaleIPv4,
  type TailscaleDeps,
  type TailscaleSnapshot,
} from "./tailscale.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, label: string, timeoutMs = 3000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (check()) return;
    await sleep(5);
  }
  assert.fail(`timed out waiting for: ${label}`);
}

/** A free UDP port on this machine, so tests never touch the real presence port. */
async function freePort(): Promise<number> {
  const probe = dgram.createSocket("udp4");
  await new Promise<void>((resolve) => probe.bind(0, resolve));
  const { port } = probe.address();
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

async function occupy(port: number): Promise<dgram.Socket> {
  const blocker = dgram.createSocket("udp4");
  await new Promise<void>((resolve, reject) => {
    blocker.once("error", reject);
    blocker.bind(port, resolve);
  });
  return blocker;
}

function closeSocket(socket: dgram.Socket) {
  return new Promise<void>((resolve) => socket.close(() => resolve()));
}

const SELF_IP = "100.100.1.1";
const PEER_IP = "100.100.1.2";

function statusJson(state = "Running", selfIp = SELF_IP): string {
  return JSON.stringify({
    BackendState: state,
    CurrentTailnet: { Name: "example.ts.net" },
    Self: { HostName: "ryans-mac", UserID: 1, TailscaleIPs: [selfIp] },
    User: { "1": { LoginName: "ryan@example.com", DisplayName: "Ryan" }, "2": { LoginName: "sam@example.com", DisplayName: "Sam" } },
    Peer: { a: { HostName: "sams-mac", UserID: 2, Online: true, TailscaleIPs: [PEER_IP] } },
  });
}

type Harness = {
  presence: ReturnType<typeof createTailscalePresence>;
  latest: () => TailscaleSnapshot;
  sockets: dgram.Socket[];
  statusCalls: () => number;
  setStatus: (next: () => Promise<string>) => void;
  setNetwork: (value: string) => void;
};

function harness(port: number, overrides: TailscaleDeps = {}): Harness {
  let snapshot: TailscaleSnapshot | null = null;
  const sockets: dgram.Socket[] = [];
  let calls = 0;
  let status: () => Promise<string> = async () => statusJson();
  let network = "en0=192.168.1.5";
  const presence = createTailscalePresence(
    { onChange: (next) => (snapshot = next) },
    {
      port,
      findCli: async () => "/fake/tailscale",
      runStatus: async () => {
        calls += 1;
        return status();
      },
      createSocket: () => {
        const socket = dgram.createSocket("udp4");
        sockets.push(socket);
        return socket;
      },
      networkFingerprint: () => network,
      statusEveryMs: 20,
      statusFailingEveryMs: 60,
      networkWatchEveryMs: 10,
      rebindMinMs: 15,
      rebindMaxMs: 60,
      ...overrides,
    },
  );
  return {
    presence,
    latest: () => snapshot ?? presence.snapshot(),
    sockets,
    statusCalls: () => calls,
    setStatus: (next) => (status = next),
    setNetwork: (value) => (network = value),
  };
}

test("isTailscaleIPv4 accepts only the 100.64.0.0/10 range", () => {
  assert.equal(isTailscaleIPv4("100.63.255.255"), false);
  assert.equal(isTailscaleIPv4("100.64.0.0"), true);
  assert.equal(isTailscaleIPv4("100.127.255.255"), true);
  assert.equal(isTailscaleIPv4("100.128.0.1"), false);
  assert.equal(isTailscaleIPv4("192.168.1.1"), false);
  assert.equal(isTailscaleIPv4("not an ip"), false);
});

test("port in use: reports the real reason, then listens once the port is freed, with no restart", async () => {
  const port = await freePort();
  const blocker = await occupy(port);
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.latest().connected, "status read");
    await waitFor(() => h.latest().help.includes("Another app"), "EADDRINUSE help");
    assert.equal(h.latest().listening, false);
    assert.match(h.latest().help, /Quit the other copy/);
    // Still retrying while the port is blocked.
    await waitFor(() => h.sockets.length >= 3, "several retries");
    assert.equal(h.latest().listening, false);

    await closeSocket(blocker);
    await waitFor(() => h.latest().listening, "rebind after port freed");
    assert.match(h.latest().help, /^Connected\./);
  } finally {
    h.presence.stop();
    try {
      blocker.close();
    } catch {
      /* already closed */
    }
  }
});

test("rebind backoff grows and is capped", async () => {
  const port = await freePort();
  const blocker = await occupy(port);
  const times: number[] = [];
  const h = harness(port, {
    rebindMinMs: 20,
    rebindMaxMs: 80,
    createSocket: () => {
      times.push(Date.now());
      return dgram.createSocket("udp4");
    },
  });
  try {
    h.presence.start();
    await waitFor(() => times.length >= 6, "six bind attempts", 5000);
    const gaps = times.slice(1).map((t, i) => t - times[i]!);
    assert.ok(gaps[1]! >= gaps[0]! - 5, `gaps should not shrink: ${gaps.join(",")}`);
    assert.ok(gaps[2]! >= 35, `third gap should be about 80ms: ${gaps.join(",")}`);
    // Cap is 80 ms (plus scheduling slack), never doubling past it.
    assert.ok(Math.max(...gaps.slice(2)) < 200, `backoff stayed capped: ${gaps.join(",")}`);
  } finally {
    h.presence.stop();
    await closeSocket(blocker);
  }
});

test("a socket error after binding drops the socket and rebinds on its own", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening, "initial listen");
    const first = h.sockets[0]!;
    first.emit("error", Object.assign(new Error("network went away"), { code: "ENETDOWN" }));
    assert.equal(h.latest().listening, false);
    assert.match(h.latest().help, /network was not ready/);
    await waitFor(() => h.latest().listening, "rebound after error");
    assert.ok(h.sockets.length >= 2);
  } finally {
    h.presence.stop();
  }
});

test("restart() (wake from sleep) rebinds immediately", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening, "initial listen");
    const count = h.sockets.length;
    const calls = h.statusCalls();
    h.presence.restart();
    await waitFor(() => h.sockets.length === count + 1, "new socket");
    await waitFor(() => h.latest().listening, "listening again");
    await waitFor(() => h.statusCalls() > calls, "status rechecked");
  } finally {
    h.presence.stop();
  }
});

test("a network change rebinds the listener and rechecks Tailscale", async () => {
  const port = await freePort();
  const h = harness(port, { statusEveryMs: 60_000, statusFailingEveryMs: 60_000 });
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening && h.latest().connected, "initial listen");
    const count = h.sockets.length;
    const calls = h.statusCalls();
    await sleep(50);
    assert.equal(h.sockets.length, count, "no change, no rebind");
    h.setNetwork("en0=10.0.0.9");
    await waitFor(() => h.sockets.length === count + 1, "rebound after network change");
    await waitFor(() => h.statusCalls() > calls, "status rechecked after network change");
    await waitFor(() => h.latest().listening, "listening after network change");
  } finally {
    h.presence.stop();
  }
});

test("Tailscale address change rebinds the listener", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening && h.latest().self?.ip === SELF_IP, "initial listen");
    const count = h.sockets.length;
    h.setStatus(async () => statusJson("Running", "100.100.9.9"));
    await waitFor(() => h.latest().self?.ip === "100.100.9.9", "new address read");
    await waitFor(() => h.sockets.length > count, "rebound after address change");
    await waitFor(() => h.latest().listening, "listening again");
  } finally {
    h.presence.stop();
  }
});

test("coming back to Running after Stopped rebinds the listener", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.setStatus(async () => statusJson("Stopped"));
    h.presence.start();
    await waitFor(() => h.latest().backendState === "Stopped", "stopped read");
    const count = h.sockets.length;
    h.setStatus(async () => statusJson("Running"));
    await waitFor(() => h.latest().connected, "running read");
    await waitFor(() => h.sockets.length > count, "rebound after Running");
    await waitFor(() => h.latest().listening, "listening again");
  } finally {
    h.presence.stop();
  }
});

test("one failed status check keeps peers; two in a row reset and show the real error; success recovers", async () => {
  const port = await freePort();
  const h = harness(port, { statusEveryMs: 15, statusFailingEveryMs: 25 });
  try {
    h.presence.start();
    await waitFor(() => h.latest().peers.length === 1 && h.latest().connected, "first good read");

    let failures = 0;
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => (release = resolve));
    h.setStatus(async () => {
      failures += 1;
      if (failures === 1) throw Object.assign(new Error("timed out"), { killed: true });
      await gate;
      throw Object.assign(new Error("timed out"), { killed: true });
    });
    await waitFor(() => failures === 1, "first failure");
    await sleep(5);
    assert.equal(h.latest().peers.length, 1, "peers survive a single failure");
    assert.equal(h.latest().connected, true);

    await waitFor(() => failures === 2, "second failure begins");
    release!();
    await waitFor(() => h.latest().peers.length === 0, "reset after two failures");
    assert.equal(h.latest().connected, false);
    assert.match(h.latest().help, /could not read Tailscale's status/);
    assert.match(h.latest().help, /did not answer within 4 seconds/);
    assert.doesNotMatch(h.latest().help, /not running/);

    h.setStatus(async () => statusJson());
    await waitFor(() => h.latest().connected && h.latest().peers.length === 1, "recovered");
    assert.match(h.latest().help, /^Connected\./);
  } finally {
    h.presence.stop();
  }
});

test("while the status check keeps failing it is retried at the slower pace", async () => {
  const port = await freePort();
  const h = harness(port, { statusEveryMs: 10, statusFailingEveryMs: 120 });
  try {
    h.setStatus(async () => {
      throw new Error("boom");
    });
    h.presence.start();
    await waitFor(() => h.statusCalls() >= 2, "two failures");
    const calls = h.statusCalls();
    await sleep(80);
    assert.equal(h.statusCalls(), calls, "no fast polling once failing");
    await waitFor(() => h.statusCalls() > calls, "slow retry still happens", 1000);
  } finally {
    h.presence.stop();
  }
});

test("a CLI that was missing is looked up again, not remembered as missing", async () => {
  const port = await freePort();
  let installed = false;
  const h = harness(port, {
    findCli: async () => (installed ? "/fake/tailscale" : null),
    statusEveryMs: 15,
    statusFailingEveryMs: 25,
  });
  try {
    h.presence.start();
    await waitFor(() => h.latest().help.startsWith("Install Tailscale"), "not found");
    installed = true;
    await waitFor(() => h.latest().cliFound && h.latest().connected, "found after install");
  } finally {
    h.presence.stop();
  }
});

test("stop() cancels pending rebinds and closes the socket", async () => {
  const port = await freePort();
  const blocker = await occupy(port);
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.sockets.length >= 2, "a retry happened");
    h.presence.stop();
    const count = h.sockets.length;
    await sleep(120);
    assert.equal(h.sockets.length, count, "no rebinds after stop");
    assert.equal(h.latest().listening, false);
  } finally {
    h.presence.stop();
    await closeSocket(blocker);
  }
});

test("a throwing socket factory is retried, not fatal", async () => {
  const port = await freePort();
  let attempts = 0;
  const h = harness(port, {
    createSocket: () => {
      attempts += 1;
      if (attempts < 3) throw Object.assign(new Error("no sockets"), { code: "EMFILE" });
      return dgram.createSocket("udp4");
    },
  });
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening, "listening after factory recovers");
    assert.equal(attempts, 3);
  } finally {
    h.presence.stop();
  }
});

test("a late error from a socket we already dropped is swallowed", async () => {
  const port = await freePort();
  const h = harness(port);
  try {
    h.presence.start();
    await waitFor(() => h.latest().listening, "listening");
    const old = h.sockets[0]!;
    h.presence.restart();
    await waitFor(() => h.sockets.length >= 2 && h.latest().listening, "restarted");
    assert.doesNotThrow(() => old.emit("error", new Error("late")));
    assert.equal(h.latest().listening, true, "the new socket is unaffected");
  } finally {
    h.presence.stop();
  }
});

test("error text for bind and status failures", () => {
  assert.match(describeBindError("EADDRINUSE"), /second copy of z8l/);
  assert.match(describeBindError("EACCES"), /firewall/);
  assert.match(describeBindError("EWEIRD"), /\(EWEIRD\)/);
  assert.match(describeBindError(""), /could not listen/);
  assert.match(describeStatusError(Object.assign(new Error("x"), { killed: true })), /did not answer/);
  assert.match(describeStatusError(Object.assign(new Error("x"), { code: "ENOENT" })), /could not run/);
  assert.match(describeStatusError(new SyntaxError("bad json")), /could not read/);
  assert.match(describeStatusError(Object.assign(new Error("x"), { stderr: "failed to connect to local tailscaled\nmore" })), /^Tailscale said: failed to connect to local tailscaled$/);
  assert.equal(describeStatusError(new Error("x")), "Tailscale's status check failed.");
});
