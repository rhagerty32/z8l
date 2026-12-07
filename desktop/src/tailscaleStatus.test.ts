import assert from "node:assert/strict";
import test from "node:test";
import type { TailscaleSnapshot } from "./desktopApi.ts";
import { ADMIN_MACHINES, GET_TAILSCALE, tailscaleCard } from "./tailscaleStatus.ts";

const SELF = { hostname: "ryans-mac", ip: "100.100.1.1", loginName: "ryan@example.com", displayName: "Ryan" };

function snap(over: Partial<TailscaleSnapshot> = {}): TailscaleSnapshot {
  return {
    cliFound: true,
    backendState: "Running",
    connected: true,
    listening: true,
    help: "",
    checked: true,
    statusError: null,
    listenError: null,
    lastConnectedAt: null,
    tailnet: "example.ts.net",
    self: SELF,
    peers: [],
    activeUsers: [],
    typers: [],
    ...over,
  };
}

const user = (email: string) => ({ email, name: email, seenAt: 1, active: true });

test("checking: before the first snapshot, or before main finished its first check", () => {
  for (const card of [tailscaleCard(snap(), false, true), tailscaleCard(snap({ checked: false, cliFound: false, connected: false, listening: false }), false, false)]) {
    assert.equal(card.network.chip, "Checking Tailscale…");
    assert.equal(card.network.value, "Checking…");
    assert.equal(card.network.detail, "Looking for Tailscale on this Mac.");
    assert.equal(card.network.action, undefined);
    assert.equal(card.teammates.chip, "Checking teammates…");
    assert.equal(card.teammates.detail, "");
  }
});

test("not installed", () => {
  const card = tailscaleCard(snap({ cliFound: false, connected: false, listening: false, backendState: "unknown", self: null, tailnet: null }), false, false);
  assert.deepEqual([card.network.tone, card.network.chip, card.network.value], ["off", "Tailscale not installed", "Not installed"]);
  assert.match(card.network.detail, /Install it, sign in, and this card fills in\.$/);
  assert.deepEqual(card.network.action, { label: "Get Tailscale", href: GET_TAILSCALE, primary: true });
  assert.deepEqual([card.teammates.tone, card.teammates.chip, card.teammates.value, card.teammates.detail], ["off", "Teammates off", "Off", "Needs Tailscale."]);
});

test("connected and listening, with and without teammates online", () => {
  const quiet = tailscaleCard(snap(), false, false);
  assert.deepEqual([quiet.network.tone, quiet.network.chip, quiet.network.value, quiet.network.detail], ["ok", "Tailscale connected", "Connected as ryan@example.com", "ryans-mac · 100.100.1.1 · example.ts.net"]);
  assert.equal(quiet.network.action, undefined);
  assert.deepEqual([quiet.teammates.tone, quiet.teammates.chip, quiet.teammates.value], ["ok", "Teammates listening", "Listening · nobody else online"]);
  assert.equal(quiet.teammates.detail, "Teammates show up here when they open z8l on example.ts.net.");
  assert.deepEqual(quiet.empty, { title: "No teammates online", detail: "Nobody else has z8l open right now." });

  const busy = tailscaleCard(snap({ activeUsers: [user("a@x.co"), user("b@x.co"), user("c@x.co")] }), false, false);
  assert.equal(busy.teammates.value, "Listening · 3 online");
  assert.equal(busy.teammates.detail, "Anyone on example.ts.net with z8l open shows up below.");
});

test("running but no address yet", () => {
  const card = tailscaleCard(snap({ connected: false, listening: false, self: null }), false, false);
  assert.deepEqual([card.network.tone, card.network.chip, card.network.value], ["wait", "Tailscale connecting…", "Connected, waiting for an address"]);
  assert.equal(card.network.detail, "Tailscale is running but hasn’t given this Mac an address yet.");
  assert.deepEqual([card.teammates.chip, card.teammates.value, card.teammates.detail], ["Teammates paused", "Paused", "Starts again once Tailscale is connected."]);
});

test("starting: first time says connecting, after a connection says reconnecting (session memory or main's lastConnectedAt)", () => {
  const down = { connected: false, listening: false, self: null, backendState: "Starting" };
  const first = tailscaleCard(snap(down), false, false);
  assert.deepEqual([first.network.tone, first.network.chip, first.network.value], ["wait", "Tailscale connecting…", "Connecting…"]);
  assert.equal(first.network.detail, "Tailscale is starting up. z8l checks again every 5 seconds.");
  assert.deepEqual([first.teammates.tone, first.teammates.chip, first.teammates.detail], ["wait", "Teammates paused", "Starts as soon as Tailscale connects."]);

  for (const again of [tailscaleCard(snap(down), true, false), tailscaleCard(snap({ ...down, lastConnectedAt: 123 }), false, false), tailscaleCard(snap({ ...down, backendState: "NoState" }), true, false)]) {
    assert.deepEqual([again.network.tone, again.network.chip, again.network.value], ["wait", "Tailscale reconnecting…", "Reconnecting…"]);
    assert.equal(again.network.detail, "Tailscale dropped for a moment. z8l checks again every 5 seconds.");
    assert.deepEqual([again.teammates.tone, again.teammates.detail], ["wait", "Back as soon as Tailscale reconnects."]);
  }
});

test("signed out", () => {
  const card = tailscaleCard(snap({ backendState: "NeedsLogin", connected: false, listening: false, self: null }), false, false);
  assert.deepEqual([card.network.tone, card.network.chip, card.network.value], ["problem", "Tailscale signed out", "Signed out"]);
  assert.equal(card.network.detail, "Sign in to Tailscale on this Mac to join your team’s network.");
  assert.deepEqual(card.network.action, { label: "Open Tailscale", ipc: "openTailscale", primary: true });
  assert.deepEqual([card.teammates.chip, card.teammates.detail], ["Teammates paused", "Starts again once Tailscale is connected."]);
});

test("waiting for approval", () => {
  const card = tailscaleCard(snap({ backendState: "NeedsMachineAuth", connected: false, listening: false, self: null }), false, false);
  assert.deepEqual([card.network.tone, card.network.chip, card.network.value], ["wait", "Tailscale waiting for approval", "Waiting for approval"]);
  assert.equal(card.network.detail, "Your Tailscale admin needs to approve this Mac before it can join.");
  assert.deepEqual(card.network.action, { label: "Open admin console", href: ADMIN_MACHINES });
  assert.deepEqual([card.teammates.tone, card.teammates.chip, card.teammates.detail], ["off", "Teammates paused", "Starts once this Mac is approved."]);
});

test("Tailscale turned off: Teammates is paused, never listening", () => {
  const card = tailscaleCard(snap({ backendState: "Stopped", connected: false, listening: false, self: null }), true, false);
  assert.deepEqual([card.network.tone, card.network.chip, card.network.value], ["off", "Tailscale off", "Turned off"]);
  assert.equal(card.network.detail, "Tailscale is installed but switched off. Turn it on from the menu bar.");
  assert.deepEqual(card.network.action, { label: "Open Tailscale", ipc: "openTailscale" });
  assert.deepEqual([card.teammates.tone, card.teammates.chip, card.teammates.value], ["off", "Teammates paused", "Paused"]);
  assert.notEqual(card.teammates.chip, "Teammates listening");
});

test("status check failed: generic reason, or the specific one main reports", () => {
  const down = { backendState: "unknown", connected: false, listening: false, self: null, tailnet: null };
  const generic = tailscaleCard(snap(down), false, false);
  assert.deepEqual([generic.network.tone, generic.network.chip, generic.network.value], ["problem", "Can’t reach Tailscale", "Status check failed"]);
  assert.equal(generic.network.detail, "z8l asked Tailscale for its status and got no answer. Tailscale may be quit or still starting.");
  assert.deepEqual(generic.network.action, { label: "Open Tailscale", ipc: "openTailscale" });
  assert.equal(generic.teammates.chip, "Teammates paused");

  assert.equal(tailscaleCard(snap({ ...down, statusError: "exec" }), false, false).network.detail, generic.network.detail);
  assert.match(tailscaleCard(snap({ ...down, statusError: "timeout" }), false, false).network.detail, /didn’t answer within 4 seconds/);
  assert.match(tailscaleCard(snap({ ...down, statusError: "parse" }), false, false).network.detail, /couldn’t read the answer/);
  assert.match(tailscaleCard(snap({ ...down, statusError: "gui" }), false, false).network.detail, /opening itself/);
  assert.match(tailscaleCard(snap({ ...down, statusError: "daemon" }), false, false).network.detail, /background service/);
});

test("connected but not listening: problem with a Try again action, and the real reason when known", () => {
  const base = { listening: false };
  const unknownReason = tailscaleCard(snap(base), false, false);
  assert.deepEqual([unknownReason.network.tone, unknownReason.network.chip], ["ok", "Tailscale connected"]);
  assert.deepEqual([unknownReason.teammates.tone, unknownReason.teammates.chip, unknownReason.teammates.value], ["problem", "Teammates not listening", "Not listening"]);
  assert.equal(
    unknownReason.teammates.detail,
    "z8l couldn’t open its teammate channel on this Mac, so you can’t see teammates and they can’t see you. Another copy of z8l is usually the cause.",
  );
  assert.deepEqual(unknownReason.teammates.action, { label: "Try again", ipc: "retryPresence" });
  assert.deepEqual(unknownReason.empty, { title: "Teammates hidden", detail: "Fix “Not listening” above to see who’s online." });

  const inUse = tailscaleCard(snap({ ...base, listenError: "EADDRINUSE" }), false, false);
  assert.match(inUse.teammates.detail, /already using port 18781/);
  const other = tailscaleCard(snap({ ...base, listenError: "EACCES" }), false, false);
  assert.match(other.teammates.detail, /The error was EACCES\./);
  assert.doesNotMatch(other.teammates.detail, /usually the cause/);
});

test("the two statuses never contradict each other", () => {
  for (const backendState of ["unknown", "Stopped", "Starting", "NoState", "NeedsLogin", "NeedsMachineAuth", "Running"]) {
    const card = tailscaleCard(snap({ backendState, connected: false, listening: false, self: null }), false, false);
    assert.notEqual(card.network.tone, "ok", backendState);
    assert.notEqual(card.teammates.tone, "ok", backendState);
    assert.notEqual(card.teammates.tone, "problem", `${backendState}: Teammates is paused, not blamed, while Tailscale is down`);
  }
});
