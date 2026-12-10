/**
 * Typing-latency benchmark for the command palette (plan §9, the headline check). Dev only:
 *
 *   Z8L_SEARCH_BENCH=1 npm run dev          (types at 120 ms and 30 ms per key, prints JSON, quits)
 *
 * Opens the palette with "/", types a 40-character script with real input events, and records in
 * the renderer: keydown → next frame latency for every key, Event Timing entries (≥ 16 ms) with
 * their processing time, and Long Tasks (> 50 ms). Run it signed in with the real cache and the
 * backfill going, and run the same file on `main` for the comparison.
 */
import { app, BrowserWindow, type WebContents } from "electron";

const SCRIPT = "what did carly say about the revenue sh"; // 40 keys with the opening "/"
const SPEEDS = [120, 30];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const INSTALL = `(() => {
  if (window.__z8lBench) return true;
  const bench = { keys: [], events: [], longtasks: [], recording: false };
  window.__z8lBench = bench;
  addEventListener("keydown", (e) => {
    if (!bench.recording) return;
    const start = e.timeStamp;
    requestAnimationFrame(() => setTimeout(() => bench.keys.push(performance.now() - start), 0));
  }, true);
  try {
    new PerformanceObserver((list) => {
      if (!bench.recording) return;
      for (const e of list.getEntries()) {
        if (e.name !== "keydown" && e.name !== "keypress" && e.name !== "keyup" && e.name !== "input") continue;
        bench.events.push({ name: e.name, duration: e.duration, processing: e.processingEnd - e.processingStart, delay: e.processingStart - e.startTime });
      }
    }).observe({ type: "event", durationThreshold: 16, buffered: false });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      if (!bench.recording) return;
      for (const e of list.getEntries()) bench.longtasks.push(e.duration);
    }).observe({ type: "longtask", buffered: false });
  } catch {}
  return true;
})()`;

function keyCodeFor(ch: string): string {
  if (ch === " ") return "Space";
  if (ch === "/") return "/";
  return ch;
}

async function type(wc: WebContents, ch: string): Promise<void> {
  const keyCode = keyCodeFor(ch);
  wc.sendInputEvent({ type: "keyDown", keyCode });
  wc.sendInputEvent({ type: "char", keyCode: ch });
  wc.sendInputEvent({ type: "keyUp", keyCode });
}

function pct(xs: number[], p: number): number {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]! * 10) / 10;
}

async function runOnce(wc: WebContents, msPerKey: number) {
  await wc.executeJavaScript(INSTALL);
  // Close anything open, then open the palette with "/".
  wc.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  wc.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await sleep(400);
  await type(wc, "/");
  await sleep(600);
  const focused = await wc.executeJavaScript(`document.activeElement?.getAttribute("role") === "combobox"`);
  await wc.executeJavaScript(`Object.assign(window.__z8lBench, { keys: [], events: [], longtasks: [], recording: true }); true`);
  for (const ch of SCRIPT) {
    await type(wc, ch);
    await sleep(msPerKey);
  }
  await sleep(1500);
  const raw = (await wc.executeJavaScript(`(() => { const b = window.__z8lBench; b.recording = false; return { keys: b.keys, events: b.events, longtasks: b.longtasks, value: document.activeElement?.value ?? null }; })()`)) as {
    keys: number[];
    events: { name: string; duration: number; processing: number; delay: number }[];
    longtasks: number[];
    value: string | null;
  };
  return {
    msPerKey,
    paletteFocused: focused,
    typedValueMatches: raw.value === SCRIPT,
    typedValue: raw.value,
    keys: raw.keys.length,
    keyToFrameP50: pct(raw.keys, 50),
    keyToFrameP95: pct(raw.keys, 95),
    keyToFrameMax: pct(raw.keys, 100),
    slowEvents16ms: raw.events.length,
    slowEventProcessingP95: pct(raw.events.map((e) => e.processing), 95),
    longTasks: raw.longtasks.length,
    longTaskMax: pct(raw.longtasks, 100),
  };
}

export function startTypingBench(): void {
  if (process.env.Z8L_SEARCH_BENCH !== "1" || app.isPackaged) return;
  app.on("browser-window-created", (_event, win: BrowserWindow) => {
    win.webContents.once("did-finish-load", () => {
      void (async () => {
        await sleep(Number(process.env.Z8L_SEARCH_BENCH_SETTLE_MS ?? 8000));
        const results = [];
        for (const speed of SPEEDS) results.push(await runOnce(win.webContents, speed));
        // Plan §9 pass: input-event processing p95 < 16 ms and no long task. keyToFrame also waits for a
        // paint, so it is reported but not gated (software rendering under xvfb ticks at ~16 ms).
        const pass = results.every((r) => r.paletteFocused && r.slowEventProcessingP95 < 16 && r.longTasks === 0);
        console.log(`[z8l-search-bench] ${JSON.stringify({ pass, results })}`);
        if (process.env.Z8L_SEARCH_BENCH_KEEP_OPEN !== "1") app.quit();
      })().catch((error) => {
        console.log(`[z8l-search-bench] failed: ${error instanceof Error ? error.message : String(error)}`);
        app.quit();
      });
    });
  });
}
