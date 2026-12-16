#!/usr/bin/env node
/** Capture smart-card UI preview PNGs over an already-running Electron (remote debugging). */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const outDir = process.argv[2] ?? "/opt/cursor/artifacts";
const port = Number(process.argv[3] ?? "9333");
const base = "http://localhost:5173";

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (m) => {
      const d = JSON.parse(m.data);
      if (d.id && this.pending.has(d.id)) {
        const { res, rej } = this.pending.get(d.id);
        this.pending.delete(d.id);
        d.error ? rej(new Error(d.error.message)) : res(d.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SHOTS = [
  { file: "smart-cards-context-github.png", query: "?smartcards=github", theme: "light", width: 1280, height: 900 },
  { file: "smart-cards-context-bill.png", query: "?smartcards=bill", theme: "light", width: 1280, height: 900 },
  { file: "smart-cards-context-bill-fallback.png", query: "?smartcards=bill-fallback", theme: "light", width: 1280, height: 900 },
  { file: "smart-cards-context-flight-dark.png", query: "?smartcards=flight", theme: "dark", width: 1280, height: 900 },
  { file: "smart-cards-gallery-light.png", query: "?smartcards=gallery", theme: "light", width: 1440, height: 900, fullPage: true },
  { file: "smart-cards-gallery-dark.png", query: "?smartcards=gallery", theme: "dark", width: 1440, height: 900, fullPage: true },
];

fs.mkdirSync(outDir, { recursive: true });

async function pageTarget() {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = list.find((t) => t.type === "page");
  if (!page) throw new Error(`No Electron page on port ${port}`);
  return page;
}

async function captureShot(shot) {
  const target = await pageTarget();
  const cdp = new Cdp(new WebSocket(target.webSocketDebuggerUrl));
  await new Promise((r) => cdp.ws.addEventListener("open", r, { once: true }));
  await cdp.send("Page.enable");
  try {
    await cdp.send("Emulation.clearDeviceMetricsOverride");
  } catch {
    /* ignore */
  }
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: shot.width,
    height: shot.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send("Page.navigate", { url: `${base}/` });
  await sleep(500);
  await cdp.eval(`localStorage.setItem("z8l-theme", ${JSON.stringify(shot.theme)}); true`);
  await cdp.send("Page.navigate", { url: `${base}${shot.query}` });
  const ready = shot.query.includes("gallery") ? ".sc-gallery-grid" : ".sc-card, .sc-fallback";
  for (let i = 0; i < 50; i++) {
    const ok = await cdp.eval(`!!document.querySelector(${JSON.stringify(ready)})`);
    if (ok) break;
    await sleep(300);
  }
  await sleep(shot.fullPage ? 2000 : 1000);
  if (shot.fullPage) {
    const tall = await cdp.eval(
      `Math.min(14000, Math.max(3600, document.documentElement.scrollHeight || 3600))`,
    );
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: shot.width,
      height: tall,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(600);
  }
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  const dest = path.join(outDir, shot.file);
  const buf = Buffer.from(data, "base64");
  const minSize = shot.fullPage ? 80_000 : 20_000;
  if (buf.length < minSize) {
    throw new Error(`Screenshot too small for ${shot.file} (${buf.length} bytes) — page may not have rendered`);
  }
  fs.writeFileSync(dest, buf);
  console.log("wrote", dest, buf.length);
  cdp.close();
}

for (const shot of SHOTS) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await captureShot(shot);
      lastErr = null;
      break;
    } catch (e) {
      lastErr = e;
      await sleep(1200);
    }
  }
  if (lastErr) throw lastErr;
  await sleep(500);
}