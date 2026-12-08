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
  const prefsFile = path.join(home, "appdata", "appData", "z8l-desktop", "prefs.json");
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
