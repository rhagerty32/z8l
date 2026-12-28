import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { resolveElectronBinary, spawnElectron, stopElectronBinary } from "./electronBin.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronPath = resolveElectronBinary(root, require("electron"));
const tsc = path.join(root, "node_modules/typescript/bin/tsc");
const url = "http://localhost:5173";

let electron = null;
let stopping = false;
let restarting = false;

function compileElectron() {
  execFileSync(process.execPath, [tsc, "-p", "tsconfig.electron.json"], {
    cwd: root,
    stdio: "inherit",
  });
  // Local search worker bundle (utility process + indexer thread) → electron-dist/search/.
  execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--config", "vite.search-worker.config.ts"], {
    cwd: root,
    stdio: "inherit",
  });
}

compileElectron();

const vite = spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js")], {
  cwd: root,
  stdio: "inherit",
});

vite.on("exit", (code) => {
  if (stopping) return;
  stopping = true;
  electron?.kill();
  if (code && code !== 0) process.exit(code);
});

async function waitForVite() {
  for (let i = 0; i < 80; i++) {
    try {
      await fetch(url);
      return;
    } catch {
      await sleep(150);
    }
  }
  throw new Error("Vite did not start on :5173");
}

await waitForVite();

function startElectron() {
  electron = spawnElectron(electronPath, ["."], {
    cwd: root,
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: url,
    },
  });
  electron.on("exit", (code, signal) => {
    electron = null;
    if (stopping || restarting) return;
    stopping = true;
    const why = signal ? `signal ${signal}` : `code ${code ?? 0}`;
    console.error(`[dev] electron exited (${why})`);
    vite.kill();
    process.exit(code ?? 0);
  });
}

function restartElectron() {
  if (stopping || restarting) return;
  restarting = true;
  try {
    compileElectron();
  } catch {
    restarting = false;
    console.error("[dev] electron compile failed; keeping the current window");
    return;
  }
  const proc = electron;
  if (!proc) {
    restarting = false;
    startElectron();
    return;
  }
  const timer = setTimeout(() => {
    if (restarting && proc.exitCode == null && proc.signalCode == null) proc.kill("SIGKILL");
  }, 1500);
  proc.once("exit", () => {
    clearTimeout(timer);
    stopElectronBinary(electronPath);
    restarting = false;
    if (stopping) return;
    startElectron();
  });
  proc.kill();
}

function debounce(fn, ms) {
  let timer;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };
}

const onElectronChange = debounce(() => {
  console.log("[dev] electron source changed — rebuilding and relaunching");
  restartElectron();
}, 400);

fs.watch(path.join(root, "electron"), { recursive: true }, (_event, filename) => {
  if (!filename) return;
  if (!/\.(ts|cjs|mjs)$/.test(filename)) return;
  onElectronChange();
});

startElectron();

function shutdown() {
  if (stopping) return;
  stopping = true;
  electron?.kill();
  vite.kill();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
