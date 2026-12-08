// Child process for newUserSignedIn.test.ts (spawned with --import ./fakeElectron.mjs). One app "launch" per process, because the sync worker is a
// singleton and the user-data path is resolved once. Prints one JSON line prefixed with RESULT.
import fs from "node:fs";
import path from "node:path";
const [scenario, dist] = process.argv.slice(2);
const home = process.env.Z8L_TEST_HOME;
const userData = path.join(home, "appdata", "appData", "z8l-desktop");
const prefsFile = path.join(userData, "prefs.json");
const readPrefs = () => { try { return JSON.parse(fs.readFileSync(prefsFile, "utf8")); } catch { return null; } };
const timers = [];
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = function (fn, ms, ...args) { timers.push(ms); return realSetTimeout(fn, ms, ...args); };
const wait = (ms) => new Promise((r) => realSetTimeout(r, ms));
const w = (await import(path.join(dist, "syncWorker.js"))).syncWorker;
const events = globalThis.__z8lEvents;
const record = process.env.Z8L_TEST_RECORD_DIR;
let pushes = 0;
const dump = (name, b) => {
  if (!record) return;
  fs.mkdirSync(record, { recursive: true });
  fs.writeFileSync(path.join(record, `${name}.json`), JSON.stringify(b));
};
const view = (b) => ({
  google: b.google?.email ?? null,
  conversations: b.conversations.length,
  syncLabel: b.syncLabel,
  firstSync: b.firstSync,
  authError: b.authError,
  livePollArmed: timers.some((ms) => ms === 60_000 || ms === 120_000),
  hasDataMode: "dataMode" in b,
});
const out = { scenario, steps: {} };

if (scenario === "stuck-setup") {
  // Old build: signed in, mail synced to disk, but prefs still say dummy.
  w.restore();
  await w.signIn();
  w.flushCache();
  fs.mkdirSync(userData, { recursive: true });
  const prefs = readPrefs() ?? {};
  fs.writeFileSync(prefsFile, JSON.stringify({ ...prefs, dataMode: "dummy" }, null, 2));
  out.steps.afterOldSignIn = view(w.bootstrap());
} else if (scenario === "launch" || scenario === "stuck-relaunch") {
  out.prefsBefore = readPrefs();
  w.restore();
  const b0 = w.bootstrap();
  out.steps.launch = view(b0);
  dump(`${scenario}-1-launch`, b0);
  await wait(1200);
  const b1 = w.bootstrap();
  out.steps.settled = view(b1);
  dump(`${scenario}-2-settled`, b1);
  out.prefsAfter = readPrefs();
} else if (scenario === "fresh-signin" || scenario === "signin-fail") {
  w.restore();
  const b0 = w.bootstrap();
  out.steps.launch = view(b0);
  dump(`${scenario}-1-launch`, b0);
  const pending = w.signIn();
  await wait(scenario === "fresh-signin" ? 300 : 1500);
  const bm = w.bootstrap();
  out.steps.duringSignIn = view(bm);
  dump(`${scenario}-2-during`, bm);
  const br = await pending;
  out.steps.signInReturned = view(br);
  dump(`${scenario}-3-returned`, br);
  await wait(300);
  const bs = w.bootstrap();
  out.steps.settled = view(bs);
  dump(`${scenario}-4-settled`, bs);
  out.prefsAfter = readPrefs();
}
if (record) {
  fs.mkdirSync(record, { recursive: true });
  fs.writeFileSync(path.join(record, `${scenario}-events.json`), JSON.stringify(events));
}
out.progress = events.filter((e) => e.channel === "z8l:sync-progress").map((e) => e.payload.label);
out.progressFirstSync = events.filter((e) => e.channel === "z8l:sync-progress").map((e) => e.payload.firstSync);
w.flushCache();
console.log("RESULT " + JSON.stringify(out));
process.exit(0);
