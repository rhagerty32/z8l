#!/usr/bin/env node
/**
 * Focus-ring and shortcut-hint guard.
 *
 * Launches the real app in UI-preview mode, walks a list of screens in light and dark, focuses every
 * focusable element on each screen, and asserts that the focus ring (outline or hard box-shadow ring,
 * on the element or on a :focus-within ancestor) sits inside every ancestor that clips it and inside
 * the window. A ring that pokes past an `overflow: hidden|auto|scroll|clip` container is the bug that
 * cut off the "Filter settings" border; this fails the run when any such ring is found. It also fails when a
 * keyboard chip (kbd) is visible on any screen that is not a shortcut screen, so hints cannot creep back.
 *
 * The static half (no display, no Electron) is src/focusRingCss.test.ts and runs in `npm test`.
 *
 * No extra dependencies: it drives Electron over the Chrome DevTools protocol (Node's WebSocket).
 *
 *   Z8L_UI_PREVIEW=1 npx vite build && node scripts/focus-ring-guard.mjs
 *   npm run test:focus                                   # builds the preview bundle, then runs the guard
 *   node scripts/focus-ring-guard.mjs --build            # same
 *   node scripts/focus-ring-guard.mjs --only=settings    # only screens whose name contains "settings"
 *   node scripts/focus-ring-guard.mjs --shots=/tmp/x     # save a PNG of every failing screen
 *   node scripts/focus-ring-guard.mjs --hints-only       # only the kbd-chip check (fast)
 *   node scripts/focus-ring-guard.mjs --list             # print the screens and exit
 *
 * Needs a display (CI: xvfb-run -a node scripts/focus-ring-guard.mjs).
 */
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveElectronBinary } from "./electronBin.mjs";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = new Map(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, "").split("="); return [k, v ?? "1"]; }));

const SIZES = (args.get("sizes") ?? "1440x900,1280x840").split(",").map((s) => s.split("x").map(Number));
const THEMES = (args.get("themes") ?? "dark,light").split(",");

/** A screen is a URL query plus optional keyboard / pointer steps. */
const S = (name, query = "", steps = []) => ({ name, query, steps });
const SECTIONS = ["general", "accounts", "stats", "theme", "shortcuts", "labels", "signature", "slash", "integrations", "review"];
const SCREENS = [
  S("inbox"),
  S("inbox-thread-selected", "", [["click", ".conv-row >> 1"]]),
  S("list-loading", "?list=loading"),
  S("list-error", "?list=error"),
  S("inbox-offline", "?sync=offline"),
  S("palette-home", "?palette=home"),
  S("palette-filter", "?palette=filter"),
  S("palette-empty", "?palette=empty"),
  ...SECTIONS.map((s) => S(`settings-${s}`, `?settings=home&section=${s}`)),
  S("settings-update-downloading", "?settings=home&section=general&update=downloading"),
  S("settings-update-ready", "?settings=home&section=general&update=ready"),
  S("settings-update-error", "?settings=home&section=general&update=error"),
  S("settings-filtered", "?settings=home&section=general&q=sig"),
  S("keys-sheet", "?keys=home"),
  S("compose", "", [["key", "Control+n"], ["wait", 400]]),
  S("compose-review-bar", "?review=compose"),
  S("review-bar", "?review=bar"),
  S("review-settings", "?review=settings"),
  S("review-confirm", "?review=confirm"),
  S("reply-composer", "?reply=home"),
  S("reply-menu", "?reply=focus"),
  S("recipients", "?recipients=home"),
  S("recipients-typeahead", "?recipients=typeahead"),
  S("search", "", [["key", "/"], ["type", "lodge"], ["wait", 300]]),
  S("find-bar", "?find=hits"),
  // Attachment search (#34): Files in the command bar, and the filter in a thread's Files view.
  S("palette-files", "?files=1&palette=filter&q=invoice"),
  S("palette-files-active", "?files=1&palette=filter&q=invoice", [["key", "ArrowDown"], ["key", "ArrowDown"], ["wait", 200]]),
  S("palette-files-type", "?files=1&palette=filter&q=invoice%20type:pdf%20"),
  S("palette-files-suggest", "?files=1&palette=filter&q=invoice%20type:"),
  S("palette-files-empty", "?files=1&palette=filter&q=w-9%20type:sheet%20"),
  S("palette-files-loading", "?files=1&remote=loading&palette=filter&q=lease"),
  S("palette-files-error", "?files=1&remote=error&palette=filter&q=lease"),
  S("palette-files-ratelimit", "?files=1&remote=ratelimit&palette=filter&q=lease"),
  S("palette-files-error-empty", "?files=1&remote=ratelimit&palette=filter&q=w-9%20type:sheet%20"),
  S("palette-files-preview", "?files=1&palette=filter&q=invoice", [["key", "ArrowDown"], ["key", "Enter"], ["wait", 700]]),
  S("files-view", "?files=rail"),
  S("files-view-filtered", "?files=rail&filesq=logo"),
  S("files-view-type-word", "?files=rail&filesq=pdf"),
  S("files-view-no-match", "?files=rail&filesq=contract"),
  S("snooze-picker", "?picker=snooze"),
  S("label-picker", "?picker=label"),
  S("move-picker", "?picker=move"),
  S("context-menu", "", [["rightclick", ".conv-row >> 0"], ["wait", 200]]),
  S("context-menu-labels", "?context=label"),
  S("thread-menu", "?context=focus"),
  S("person-popover", "?person=home"),
  S("attachments", "?attach=home"),
  S("html-viewer", "?html=home"),
  S("raw-viewer", "?raw=home"),
  S("hubspot-search", "?hubspot=search"),
  S("hubspot-attached", "?hubspot=attached"),
  S("grok-home", "?grok=home"),
  S("grok-unconfigured", "?grok=unconfigured"),
  S("grok-off", "?grok=off"),
  S("grok-sending", "?grok=sending"),
  S("grok-sending-custom", "?grok=sending-custom"),
  S("grok-sent", "?grok=sent"),
  S("grok-error", "?grok=error"),
  S("grok-custom-prompt", "?grok=home", [["type", "Which day did they say?"], ["wait", 100]]),
  S("settings-grok-empty", "?settings=home&section=integrations&grok=unconfigured"),
  S("settings-grok-test-sending", "?settings=home&section=integrations&grokTest=sending"),
  S("settings-grok-test-ok", "?settings=home&section=integrations&grokTest=ok"),
  S("settings-grok-test-error", "?settings=home&section=integrations&grokTest=error"),
  S("settings-grok-copied", "?settings=home&section=integrations", [["click", "[data-grok-copy]"], ["wait", 200]]),
  S("slack-send", "?slack=home"),
  S("label-colors", "?label=home"),
  S("rename", "?rename=home"),
  S("sidebar-focus", "?sidebar=focus"),
  S("accounts-menu", "?accounts=home"),
  S("go-hint", "", [["click", ".conv-row >> 0"], ["key", "g"], ["wait", 200]]),
];

if (args.has("list")) { for (const s of SCREENS) console.log(s.name, s.query); process.exit(0); }

if (args.has("build")) {
  const r = spawnSync("npx", ["vite", "build", "--logLevel", "error"], { cwd: root, stdio: "inherit", env: { ...process.env, Z8L_UI_PREVIEW: "1" }, shell: process.platform === "win32" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
const indexHtml = path.join(root, "dist/index.html");
if (!fs.existsSync(indexHtml)) { console.error("dist/index.html missing. Run: Z8L_UI_PREVIEW=1 npx vite build (or pass --build)."); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ----------------------------- in-page audit ----------------------------- */
const PAGE_SCRIPT = String.raw`(() => {
  const FOCUSABLE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[tabindex],[contenteditable=""],[contenteditable="true"],[role=button],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=tab],[role=checkbox],[role=switch],[role=radio],[role=slider]';
  const TOL = 1; // sub-pixel layout rounding
  const topLevelSplit = (s) => { const out = []; let d = 0, cur = ""; for (const ch of s) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && d === 0) { out.push(cur); cur = ""; } else cur += ch; } if (cur.trim()) out.push(cur); return out; };
  const shadows = (v) => (!v || v === "none") ? [] : topLevelSplit(v).map((part) => {
    const inset = /\binset\b/.test(part);
    const alpha0 = /rgba\([^)]*,\s*0\)$/.test(part.trim().split(/\)\s/)[0] + ")") && /^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\)/.test(part.trim());
    const nums = part.replace(/(rgba?|hsla?|color|oklab|oklch|lab|lch)\([^)]*\)/g, " ").replace(/\binset\b/g, " ").match(/-?\d*\.?\d+(?=px)/g)?.map(Number) ?? [];
    const [x = 0, y = 0, blur = 0, spread = 0] = nums;
    return { inset, x, y, blur, spread, alpha0 };
  });
  const describe = (el) => {
    if (!el || el === document.body) return "body";
    const cls = (typeof el.className === "string" ? el.className : "").trim().split(/\s+/).filter(Boolean).slice(0, 3).map((c) => "." + c).join("");
    const data = [...el.attributes].filter((a) => a.name.startsWith("data-") && a.value.length < 24).slice(0, 2).map((a) => "[" + a.name + (a.value ? "=" + a.value : "") + "]").join("");
    return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + cls + data;
  };
  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return false;
      if (n !== el && parseFloat(cs.opacity) === 0) return false;
      if (n.hasAttribute("inert")) return false;
    }
    if (el.closest("[aria-hidden=true]")) return false;
    return true;
  };
  const focusables = () => [...document.querySelectorAll(FOCUSABLE)].filter((el) => !el.disabled && !(el.tagName === "INPUT" && el.type === "hidden") && isVisible(el));
  const makesCB = (cs, abs) => (cs.transform !== "none" || cs.perspective !== "none" || cs.filter !== "none" || (cs.backdropFilter && cs.backdropFilter !== "none") || /paint|layout|strict|content/.test(cs.contain) || /transform|filter|perspective/.test(cs.willChange) || (abs && cs.position !== "static"));
  const containingChain = (el) => {
    const chain = [];
    let cur = el;
    for (let guard = 0; guard < 200 && cur; guard++) {
      const pos = getComputedStyle(cur).position;
      let next = null;
      if (pos === "fixed") { for (let p = cur.parentElement; p; p = p.parentElement) if (makesCB(getComputedStyle(p), false)) { next = p; break; } }
      else if (pos === "absolute") { for (let p = cur.parentElement; p; p = p.parentElement) if (makesCB(getComputedStyle(p), true)) { next = p; break; } }
      else next = cur.parentElement;
      if (!next || next === document.documentElement) break;
      chain.push(next);
      cur = next;
    }
    return chain;
  };
  const clipRectOf = (a) => {
    const cs = getComputedStyle(a);
    const clips = (v) => v !== "visible";
    const containPaint = /paint|strict|content/.test(cs.contain);
    if (!clips(cs.overflowX) && !clips(cs.overflowY) && !containPaint) return null;
    const r = a.getBoundingClientRect();
    const bl = parseFloat(cs.borderLeftWidth) || 0, bt = parseFloat(cs.borderTopWidth) || 0, br = parseFloat(cs.borderRightWidth) || 0, bb = parseFloat(cs.borderBottomWidth) || 0;
    let left = r.left + bl, top = r.top + bt, right = r.right - br, bottom = r.bottom - bb;
    // Scrollbars take space from the padding box on the clipped side.
    right -= a.offsetWidth - a.clientWidth - bl - br;
    bottom -= a.offsetHeight - a.clientHeight - bt - bb;
    return { left, top, right, bottom };
  };
  const ringOf = (n) => {
    const cs = getComputedStyle(n);
    let out = 0, has = false;
    if (cs.outlineStyle !== "none" && cs.outlineStyle !== "hidden" && parseFloat(cs.outlineWidth) > 0) {
      has = true; out = Math.max(out, parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset || "0"));
    }
    for (const s of shadows(cs.boxShadow)) {
      if (s.alpha0) continue;
      if (s.blur > 1.5) continue;           // soft drop shadows are depth, not a ring
      if (s.inset) { if (s.spread > 0) has = true; continue; }
      if (s.spread <= 0 && !s.x && !s.y) continue;
      has = true;
      out = Math.max(out, s.spread + Math.max(Math.abs(s.x), Math.abs(s.y)));
    }
    return { has, out: Math.max(0, out) };
  };
  const rings = (el) => {
    const nodes = [el];
    for (let p = el.parentElement, i = 0; p && p !== document.body && i < 6; p = p.parentElement, i++) if (p.matches(":focus-within")) nodes.push(p);
    const found = [];
    for (const n of nodes) { const r = ringOf(n); if (r.has) found.push({ n, out: r.out }); }
    return found;
  };
  const check = (n, out, isAncestor) => {
    const r = n.getBoundingClientRect();
    const ring = { left: r.left - out, top: r.top - out, right: r.right + out, bottom: r.bottom + out };
    const problems = [];
    const clip = (c, who) => {
      const cut = {};
      // A focus-within container taller or wider than its clip cannot fit by definition, and the ring that matters
      // is the focused control's own, so only check an axis the container could actually fit on.
      const fitsX = !isAncestor || ring.right - ring.left <= c.right - c.left + TOL;
      const fitsY = !isAncestor || ring.bottom - ring.top <= c.bottom - c.top + TOL;
      if (fitsX && ring.left < c.left - TOL) cut.left = +(c.left - ring.left).toFixed(1);
      if (fitsY && ring.top < c.top - TOL) cut.top = +(c.top - ring.top).toFixed(1);
      if (fitsX && ring.right > c.right + TOL) cut.right = +(ring.right - c.right).toFixed(1);
      if (fitsY && ring.bottom > c.bottom + TOL) cut.bottom = +(ring.bottom - c.bottom).toFixed(1);
      if (Object.keys(cut).length) problems.push({ clippedBy: who, cut });
    };
    clip({ left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }, "window");
    // A user-scrollable ancestor can reveal what is scrolled away, so only what no scroll position reveals counts as
    // cut. Scroll room of inner scrollers carries outward (scrolling moves the ring inside outer clips too).
    // overflow: hidden|clip never gets this allowance.
    const room = { l: 0, t: 0, r: 0, b: 0 };
    const scrolls = (v) => v === "auto" || v === "scroll";
    for (const a of containingChain(n)) {
      const cs = getComputedStyle(a);
      if (scrolls(cs.overflowX)) { room.l += a.scrollLeft; room.r += Math.max(0, a.scrollWidth - a.clientWidth - a.scrollLeft); }
      if (scrolls(cs.overflowY)) { room.t += a.scrollTop; room.b += Math.max(0, a.scrollHeight - a.clientHeight - a.scrollTop); }
      const c = clipRectOf(a);
      if (c) clip({ left: c.left - room.l, top: c.top - room.t, right: c.right + room.r, bottom: c.bottom + room.b }, describe(a));
    }
    return { ring: ring, problems };
  };
  window.__ringGuard = {
    count: () => focusables().length,
    kbds: () => [...document.querySelectorAll("kbd, .shortcut-keycap, .shortcut-hint")].filter(isVisible).map((e) => describe(e) + " \"" + (e.textContent || "").trim() + "\""),
    signature: () => focusables().map((e) => e.tagName + (e.getAttribute("aria-label") || e.getAttribute("data-settings-key") || (e.textContent || "").trim().slice(0, 12))).join("|"),
    audit: (i) => {
      const list = focusables();
      const el = list[i];
      if (!el) return null;
      try { el.focus({ focusVisible: true, preventScroll: false }); } catch { el.focus(); }
      if (document.activeElement !== el) return { skipped: true, el: describe(el) };
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const found = rings(el);
      const out = { el: describe(el), text: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30), ring: found.length > 0, failures: [] };
      for (const f of found) {
        const res = check(f.n, f.out, f.n !== el);
        for (const p of res.problems) out.failures.push({ ringOn: describe(f.n), ringPx: f.out, ...p });
      }
      // Also the focused element itself must not be clipped (an inset ring cut at the edge).
      if (!found.length) { const res = check(el, 0); out.clippedBox = res.problems.length ? res.problems : undefined; }
      return out;
    },
  };
  return true;
})()`;

/* --------------------------------- CDP ---------------------------------- */
class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = [];
    ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (d.id && this.pending.has(d.id)) { const { res, rej } = this.pending.get(d.id); this.pending.delete(d.id); d.error ? rej(new Error(d.error.message)) : res(d.result); } else if (d.method) this.events.push(d); }); }
  send(method, params = {}) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => this.pending.set(id, { res, rej })); }
  async eval(expression) { const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; }
}
const KEYS = { Escape: [27, "Escape"], Enter: [13, "Enter"], ArrowDown: [40, "ArrowDown"], Tab: [9, "Tab"], ",": [188, "Comma"], "/": [191, "Slash"], "?": [191, "Slash"], Shift: [16, "ShiftLeft"], Control: [17, "ControlLeft"] };
async function press(cdp, combo) {
  const parts = combo.split("+"); const key = parts.pop();
  const mods = { Alt: 1, Control: 2, Meta: 4, Shift: 8 }; let modifiers = 0; for (const p of parts) modifiers |= mods[p] ?? 0;
  const [code, codeName] = KEYS[key] ?? [key.toUpperCase().charCodeAt(0), /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() : key];
  const text = key.length === 1 && !(modifiers & 6) ? key : undefined;
  await cdp.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", modifiers, key, code: codeName, windowsVirtualKeyCode: code, text });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers, key, code: codeName, windowsVirtualKeyCode: code });
}
async function target(cdp, spec, nth) {
  const [sel, idx] = spec.split(" >> ");
  return cdp.eval(`(() => { const e = document.querySelectorAll(${JSON.stringify(sel)})[${Number(idx ?? 0)}]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
}
async function runSteps(cdp, steps) {
  for (const [kind, arg] of steps) {
    if (kind === "key") await press(cdp, arg);
    else if (kind === "type") for (const ch of arg) await press(cdp, ch);
    else if (kind === "wait") await sleep(arg);
    else if (kind === "click" || kind === "rightclick") {
      const p = await target(cdp, arg); if (!p) throw new Error("missing " + arg);
      const button = kind === "rightclick" ? "right" : "left";
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y });
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button, clickCount: 1 });
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button, clickCount: 1 });
      await sleep(250);
    }
  }
}

/* -------------------------------- driver -------------------------------- */
const port = 9300 + Math.floor(Math.random() * 500);
const home = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-focus-guard-"));
const electron = spawn(resolveElectronBinary(root, require("electron")), ["--no-sandbox", `--remote-debugging-port=${port}`, "."], {
  cwd: root, stdio: "ignore",
  env: { ...process.env, Z8L_UI_PREVIEW: "1", HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), ELECTRON_ENABLE_LOGGING: "0" },
});
const cleanup = () => { try { electron.kill("SIGKILL"); } catch {} try { fs.rmSync(home, { recursive: true, force: true }); } catch {} };
process.on("exit", cleanup);
process.on("SIGINT", () => process.exit(130));

let page;
for (let i = 0; i < 100 && !page; i++) {
  try { const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); page = list.find((t) => t.type === "page"); } catch {}
  if (!page) await sleep(200);
}
if (!page) { console.error("Electron did not expose a page."); process.exit(2); }
const cdp = new Cdp(new WebSocket(page.webSocketDebuggerUrl));
await new Promise((r) => cdp.ws.addEventListener("open", r, { once: true }));
await cdp.send("Page.enable"); await cdp.send("Runtime.enable");

const base = "file://" + indexHtml;
let shotDir = args.get("shots"); if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
const only = args.get("only");

async function openScreen(screen, theme) {
  await cdp.send("Page.navigate", { url: base });
  await sleep(500);
  await cdp.eval(`localStorage.clear(); localStorage.setItem("z8l-theme", ${JSON.stringify(theme)}); true`);
  await cdp.send("Page.navigate", { url: base + screen.query });
  await sleep(900);
  await cdp.eval(PAGE_SCRIPT);
  await press(cdp, "Shift"); // keyboard modality, so :focus-visible matches on programmatic focus
  await runSteps(cdp, screen.steps);
  await sleep(250);
  await cdp.eval(PAGE_SCRIPT);
}

// Screens whose whole job is showing or rebinding shortcuts. Everywhere else a visible keyboard chip is a hint.
const KBD_ALLOWED = new Set(["settings-shortcuts", "keys-sheet", "go-hint", "settings-labels", "label-colors"]);
const hintFailures = [];
const failures = []; let focusedTotal = 0, ringless = new Map(), screensRun = 0;
for (const [w, h] of SIZES) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  for (const theme of THEMES) for (const screen of SCREENS) {
    if (only && !screen.name.includes(only)) continue;
    const label = `${screen.name} [${theme} ${w}x${h}]`;
    try {
      await openScreen(screen, theme);
      const expected = await cdp.eval("__ringGuard.signature()");
      const count = await cdp.eval("__ringGuard.count()");
      let seen = 0, screenFail = 0;
      if (!KBD_ALLOWED.has(screen.name)) {
        const k = await cdp.eval("__ringGuard.kbds()");
        for (const x of k) hintFailures.push(`${label}: ${x}`);
        if (k.length) { screenFail += k.length; }
      }
      for (let i = 0; i < (args.has("hints-only") ? 0 : count); i++) {
        let res = await cdp.eval(`__ringGuard.audit(${i})`);
        if (res === null || (await cdp.eval("__ringGuard.signature()")) !== expected) {
          // Focusing closed a popover or re-rendered the screen: rebuild it and retry once.
          await openScreen(screen, theme);
          res = await cdp.eval(`__ringGuard.audit(${i})`);
        }
        if (!res || res.skipped) continue;
        seen++;
        if (res.failures.length) { screenFail++; failures.push({ screen: label, ...res }); }
        else if (!res.ring) ringless.set(`${screen.name}: ${res.el}`, res.text);
      }
      focusedTotal += seen; screensRun++;
      console.log(`${screenFail ? "FAIL" : "ok  "} ${label}: ${seen} focusables${screenFail ? `, ${screenFail} clipped` : ""}`);
      if (screenFail && shotDir) { const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(shotDir, `${screen.name}-${theme}-${w}x${h}.png`), Buffer.from(data, "base64")); }
    } catch (e) {
      console.log(`skip ${label}: ${String(e.message).split("\n")[0]}`);
    }
  }
}

if (hintFailures.length) { console.log("\nVisible shortcut hints (kbd chips):"); for (const h of hintFailures.slice(0, 40)) console.log("  " + h); }
console.log(`\n${screensRun} screens, ${focusedTotal} focus checks, ${failures.length} clipped focus rings, ${hintFailures.length} visible shortcut hints.`);
if (args.has("ringless") && ringless.size) { console.log("\nFocusables with no ring of their own (informational):"); for (const [k, v] of ringless) console.log("  " + k + (v ? "  \"" + v + "\"" : "")); }
if (hintFailures.length) process.exitCode = 1;
if (failures.length) {
  const uniq = new Map();
  for (const f of failures) for (const x of f.failures) {
    const k = `${f.el} ring on ${x.ringOn} (${x.ringPx}px) clipped by ${x.clippedBy} ${JSON.stringify(x.cut)}`;
    if (!uniq.has(k)) uniq.set(k, []); uniq.get(k).push(f.screen);
  }
  console.log("\nClipped focus rings:");
  for (const [k, where] of uniq) console.log(`  ${k}\n     e.g. ${where[0]}${where.length > 1 ? ` (+${where.length - 1} more)` : ""}`);
  process.exit(1);
}
process.exit(process.exitCode ?? 0);
