import { spawn, execSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const electronPath = require("electron");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const url = "http://localhost:5173";

execSync("npx tsc -p tsconfig.electron.json", { cwd: root, stdio: "inherit" });

const vite = spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js")], {
  cwd: root,
  stdio: "inherit",
});

vite.on("exit", (code) => {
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

const electron = spawn(electronPath, ["."], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    VITE_DEV_SERVER_URL: url,
  },
});

electron.on("exit", (code) => {
  vite.kill();
  process.exit(code ?? 0);
});

process.on("SIGINT", () => {
  electron.kill();
  vite.kill();
  process.exit(0);
});
process.on("SIGTERM", () => {
  electron.kill();
  vite.kill();
  process.exit(0);
});
