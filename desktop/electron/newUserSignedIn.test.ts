import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * New users must see their real mail after signing in, never a demo/dummy mailbox (removed).
 * Each step runs the compiled main-process sync worker in its own child process with a fake Electron
 * and a fake Google (electron/testing), so a "launch" is a fresh process with its own profile.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const support = path.resolve(here, "../electron/testing");

type View = {
  google: string | null;
  conversations: number;
  syncLabel: string;
  firstSync: boolean;
  authError: string | null;
  livePollArmed: boolean;
  hasDataMode: boolean;
};
type Result = {
  scenario: string;
  steps: Record<string, View>;
  prefsBefore?: Record<string, unknown> | null;
  prefsAfter?: Record<string, unknown> | null;
  progress: string[];
  progressFirstSync: boolean[];
  signInReturnedAt?: number;
  t1Invite?: { uid: string; title: string } | null;
  t1MessageInvite?: boolean;
  net?: { kind: string; start: number; end: number }[];
  firstMailboxSignal?: number | null;
  labels?: string[];
  strippedRows?: number;
  storedInvites?: number;
  t1InMemoryAtLaunch?: boolean;
  deltasWithT1?: number;
  firstDeltaHasInvite?: boolean | null;
  anyBareDelta?: boolean;
};

function run(scenario: string, home: string, extraEnv: Record<string, string> = {}): Result {
  const result = spawnSync(
    process.execPath,
    ["--import", path.join(support, "fakeElectron.mjs"), path.join(support, "newUserScenario.mjs"), scenario, here],
    {
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        Z8L_TEST_HOME: home,
        GOOGLE_CLIENT_ID: "test-client",
        GOOGLE_CLIENT_SECRET: "test-secret",
        Z8L_UI_PREVIEW: "",
        ...extraEnv,
      },
    },
  );
  const line = result.stdout.split("\n").find((l) => l.startsWith("RESULT "));
  assert.ok(line, `no result from ${scenario}\n${result.stdout}\n${result.stderr}`);
  return JSON.parse(line.slice("RESULT ".length)) as Result;
}

function profile(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "z8l-new-user-"));
}

test("fresh install: signed out at launch, then sign-in shows Syncing… and the real mail, with live updates", () => {
  const home = profile();
  const r = run("fresh-signin", home, { Z8L_TEST_GMAIL_DELAY_MS: "150" });
  assert.equal(r.steps.launch.google, null, "fresh profile is signed out");
  assert.equal(r.steps.launch.conversations, 0);
  assert.equal(r.steps.launch.hasDataMode, false, "no dataMode in the snapshot");

  assert.equal(r.steps.duringSignIn.google, "cooper@example.com");
  assert.match(r.steps.duringSignIn.syncLabel, /…$/, "syncing state while the first sync runs");
  assert.equal(r.steps.duringSignIn.firstSync, true, "the first pull of a new account says so (list header, progress line, skeleton rows)");
  assert.ok(r.progressFirstSync.includes(true), "progress events carry firstSync");
  assert.equal(r.steps.signInReturned.firstSync, false, "not a first sync once the pull is done");
  assert.ok(r.progress.some((label) => label.startsWith("Syncing")), "progress pushed to the window");

  assert.equal(r.steps.signInReturned.google, "cooper@example.com");
  assert.equal(r.steps.signInReturned.conversations, 3, "real mail after sign-in");
  assert.equal(r.steps.signInReturned.livePollArmed, true, "live updates started");
  assert.equal(r.prefsAfter?.dataMode, undefined, "no dataMode pref written");
});

test("stuck user from an older build (signed in, prefs say dummy) sees their saved mail on relaunch", () => {
  const home = profile();
  run("stuck-setup", home);
  const prefsFile = path.join(home, "appdata", "appData", "z8l-desktop-dev", "prefs.json");
  assert.equal(JSON.parse(fs.readFileSync(prefsFile, "utf8")).dataMode, "dummy");

  const r = run("stuck-relaunch", home);
  assert.equal(r.steps.launch.google, "cooper@example.com");
  assert.equal(r.steps.launch.conversations, 3, "saved mail shows at launch");
  assert.equal(r.steps.settled.conversations, 3);
  assert.equal(r.steps.launch.livePollArmed, true, "live updates started");
});

test("a failed first sync after sign-in shows an error with Retry, not an empty inbox", () => {
  const home = profile();
  const r = run("signin-fail", home, { Z8L_TEST_GMAIL_FAIL: "1" });
  assert.equal(r.steps.signInReturned.google, "cooper@example.com");
  assert.equal(r.steps.signInReturned.conversations, 0);
  assert.ok(r.steps.signInReturned.authError, "error surfaced for the Retry state");
  assert.equal(r.steps.signInReturned.syncLabel, "");
  assert.equal(r.steps.signInReturned.livePollArmed, true, "live updates keep trying");
});

test("UI preview stays signed out and never touches Gmail", () => {
  const home = profile();
  const r = run("fresh-signin", home, { Z8L_UI_PREVIEW: "1" });
  assert.equal(r.steps.signInReturned.google, null);
  assert.equal(r.steps.signInReturned.conversations, 0);
});

const CALENDAR_ENV = {
  Z8L_TEST_GMAIL_DELAY_MS: "120",
  Z8L_TEST_CALENDAR_DELAY_MS: "200",
  Z8L_TEST_INVITES: "1",
  Z8L_TEST_SCOPE: "https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events",
};

test("brand-new Google sign-in with Calendar: Gmail, Calendar and invite detection run side by side in one pipeline", () => {
  const home = profile();
  const r = run("fresh-signin-calendar", home, {
    Z8L_TEST_GMAIL_DELAY_MS: "120",
    Z8L_TEST_CALENDAR_DELAY_MS: "200",
    Z8L_TEST_INVITES: "1",
    Z8L_TEST_SCOPE: "https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events",
  });
  const net = r.net ?? [];
  const threads = net.filter((e) => e.kind === "threads");
  const sweep = net.find((e) => e.kind === "invite-sweep");
  const calendar = net.find((e) => e.kind === "calendar");
  assert.ok(threads.length > 0, "Gmail pull ran");
  assert.ok(sweep, "invite sweep ran");
  assert.ok(calendar, "Calendar fetch ran");
  const lastThreadEnd = Math.max(...threads.map((e) => e.end));
  assert.ok(sweep!.start < lastThreadEnd, `invite sweep started (${sweep!.start}ms) before the Gmail pull ended (${lastThreadEnd}ms)`);
  assert.ok(calendar!.start < lastThreadEnd, `Calendar fetch started (${calendar!.start}ms) before the Gmail pull ended (${lastThreadEnd}ms)`);
  assert.ok(r.firstMailboxSignal !== null && r.firstMailboxSignal! <= threads[0]!.end, "indexing is signalled before the first Gmail page lands");
  assert.equal(r.steps.signInReturned.conversations, 3, "real mail after sign-in");
  assert.equal(r.steps.settled.syncLabel, "", "the shared indicator clears once every first-sync task settles");
  assert.equal(r.t1Invite?.uid, "pipeline-1@google.com", "the sweep's invite landed on its thread row");
  assert.equal(r.t1MessageInvite, true, "and on its message");
  assert.ok((r.labels ?? []).some((label) => label.startsWith("Syncing")), "progress came through the one syncing indicator");
});

test("opening a thread whose SQLite copy lost its invite never pushes the bare message (no raw-email flash)", () => {
  const home = profile();
  const first = run("fresh-signin-calendar", home, CALENDAR_ENV);
  assert.equal(first.t1MessageInvite, true);
  const r = run("relaunch-open-stripped", home, { ...CALENDAR_ENV, Z8L_TEST_GMAIL_DELAY_MS: "0" });
  assert.ok((r.strippedRows ?? 0) >= 1, "the message JSON really lost its invite");
  assert.ok((r.storedInvites ?? 0) >= 1, "the invite table still has it");
  assert.equal(r.t1InMemoryAtLaunch, false, "thread body was cold (in SQLite) at launch");
  assert.ok((r.deltasWithT1 ?? 0) >= 1, "opening pushed the thread");
  assert.equal(r.firstDeltaHasInvite, true, "the first frame already has the parsed invite");
  assert.equal(r.anyBareDelta, false, "no frame ever shows the message without it");
});
