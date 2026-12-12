import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The keymap is the only place a shortcut may be defined. This test reads the source and fails when a
 * keyboard handler decides on a hardcoded letter, a hardcoded chord, or a literal accelerator.
 *
 * What is allowed in a handler:
 *  - Plain widget keys: arrows, Home, End, Enter, Escape, Space, Backspace, Delete, page keys. keyRouter.ts sits in
 *    front of every widget and translates the "Menus and dialogs", sidebar, inspector, Settings, and list
 *    bindings into these names, so rebinding them still works.
 *  - Tab (focus order), IME events, and the bare modifier keys.
 *  - Typed characters in text transforms (markdown triggers), which are input and not shortcuts.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const electronDir = path.join(here, "..", "electron");

/** Files that implement the keymap itself, or that read keys as text. Each entry says why. */
const ALLOWED_FILES: Record<string, string> = {
  "shortcuts.ts": "the registry",
  "keyRouter.ts": "translates the keymap into widget key names",
  "composerMarkdown.ts": "markdown triggers are typed characters, not shortcuts",
};

const WIDGET_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Enter",
  "Escape",
  " ",
  "Spacebar",
  "Backspace",
  "Delete",
  "Tab",
  "Process",
  "Shift",
  "Meta",
  "Control",
  "Alt",
  "ContextMenu",
  "Unidentified",
]);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** Drop comments and string-only noise that would hide or fake a match. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

const EVENT_VAR = String.raw`(?:e|ev|evt|event|ke|keyEvent|nativeEvent|e\.nativeEvent|event\.nativeEvent)`;

type Finding = { file: string; line: number; text: string; why: string };

export function scanSource(file: string, raw: string): Finding[] {
  const text = stripComments(raw);
  const findings: Finding[] = [];
  const lineOf = (index: number) => text.slice(0, index).split("\n").length;
  const snippet = (index: number) => text.slice(index, index + 90).split("\n")[0].trim();

  // 1. event.key compared with a literal that is not a plain widget key.
  const literalCompare = new RegExp(
    String.raw`\b${EVENT_VAR}\.key(?:\.toLowerCase\(\))?\s*[!=]==?\s*(["'])((?:\\.|(?!\1).)*)\1|(["'])((?:\\.|(?!\3).)*)\3\s*[!=]==?\s*${EVENT_VAR}\.key\b`,
    "g",
  );
  for (const match of text.matchAll(literalCompare)) {
    const lit = match[2] ?? match[4] ?? "";
    if (WIDGET_KEYS.has(lit)) continue;
    findings.push({ file, line: lineOf(match.index!), text: snippet(match.index!), why: `hardcoded key "${lit}"` });
  }

  // 2. A plain widget key combined with a positive modifier test in the same statement is a hardcoded chord.
  const widgetCompare = new RegExp(
    String.raw`\b${EVENT_VAR}\.key\s*[!=]==?\s*(["'])((?:\\.|(?!\1).)*)\1`,
    "g",
  );
  for (const match of text.matchAll(widgetCompare)) {
    if (!WIDGET_KEYS.has(match[2])) continue;
    if (match[0].includes("!==")) continue; // `key !== "Escape" || meta` is a guard that bails out
    const start = Math.max(text.lastIndexOf(";", match.index!), text.lastIndexOf("{", match.index!), text.lastIndexOf("\n\n", match.index!));
    const endCandidates = [text.indexOf(";", match.index!), text.indexOf("{", match.index!), text.indexOf(")\n", match.index!)].filter((n) => n >= 0);
    const end = endCandidates.length ? Math.min(...endCandidates) : match.index! + 160;
    const statement = text.slice(start + 1, end);
    // `if (key === "Enter" && shift) return;` bails out of the handler. That is a guard, not a chord.
    if (/\)\s*return\b/.test(statement) || /^\s*\{?\s*return\b/.test(text.slice(end, end + 40))) continue;
    for (const mod of statement.matchAll(new RegExp(String.raw`(!?)\s*\(?\s*${EVENT_VAR}\.(metaKey|ctrlKey|altKey)\b`, "g"))) {
      if (mod[1] === "!") continue;
      // `(meta || ctrl || alt)` inside a negated group is also a guard.
      const before = statement.slice(Math.max(0, mod.index! - 12), mod.index!);
      if (/!\s*\(\s*$/.test(before) || /\|\|\s*$/.test(before) && /!\s*\(/.test(statement.slice(0, mod.index!))) continue;
      findings.push({
        file,
        line: lineOf(match.index!),
        text: snippet(match.index!),
        why: `"${match[2]}" combined with ${mod[2]} is a hardcoded chord`,
      });
      break;
    }
  }

  // 3. A switch on the key.
  for (const match of text.matchAll(new RegExp(String.raw`switch\s*\(\s*${EVENT_VAR}\.key\s*\)\s*\{([\s\S]*?)\n\s*\}`, "g"))) {
    for (const c of match[1].matchAll(/case\s+(["'])((?:\\.|(?!\1).)*)\1/g)) {
      if (!WIDGET_KEYS.has(c[2])) {
        findings.push({ file, line: lineOf(match.index!), text: snippet(match.index!), why: `switch case "${c[2]}"` });
      }
    }
  }

  // 4. Matching a binding that is not in the registry.
  for (const match of text.matchAll(/eventMatchesBinding\(\s*[^,]+,\s*\{/g)) {
    findings.push({ file, line: lineOf(match.index!), text: snippet(match.index!), why: "eventMatchesBinding with an inline binding" });
  }

  // 5. Event codes are chords too.
  for (const match of text.matchAll(new RegExp(String.raw`\b${EVENT_VAR}\.code\s*[!=]==?`, "g"))) {
    findings.push({ file, line: lineOf(match.index!), text: snippet(match.index!), why: "event.code comparison" });
  }
  return findings;
}

function formatFindings(findings: Finding[]): string {
  return findings.map((f) => `${f.file}:${f.line}  ${f.why}  ${f.text}`).join("\n");
}

test("no keydown handler decides on a hardcoded letter or chord", () => {
  const findings: Finding[] = [];
  for (const file of sourceFiles(here)) {
    const rel = path.relative(here, file);
    if (ALLOWED_FILES[rel]) continue;
    findings.push(...scanSource(rel, fs.readFileSync(file, "utf8")));
  }
  assert.equal(findings.length, 0, `Move these into shortcuts.ts:\n${formatFindings(findings)}`);
});

test("the Electron main process has no literal accelerators or global shortcuts", () => {
  const offenders: string[] = [];
  for (const file of sourceFiles(electronDir)) {
    const rel = path.relative(electronDir, file);
    if (rel === "shortcutPrefs.ts") continue;
    const text = stripComments(fs.readFileSync(file, "utf8"));
    if (/globalShortcut/.test(text)) offenders.push(`${rel}: globalShortcut`);
    if (/\baccelerator\s*:\s*["'`]/.test(text)) offenders.push(`${rel}: literal accelerator`);
    // editorKeyBridge.ts sees Option+Up before the page does and forwards the raw key.
    if (/before-input-event/.test(text) && rel !== "editorKeyBridge.ts") offenders.push(`${rel}: before-input-event`);
  }
  assert.deepEqual(offenders, []);
});

test("the guard catches the shapes it is meant to catch", () => {
  const bad = (code: string) => scanSource("x.tsx", code).length;
  assert.equal(bad(`if (e.key === "j") run();`), 1);
  assert.equal(bad(`if (event.key.toLowerCase() === "d") run();`), 1);
  assert.equal(bad(`if (event.key === "Enter" && event.metaKey) send();`), 1);
  assert.equal(bad(`if ((event.metaKey || event.ctrlKey) && event.key === "Backspace") x();`), 1);
  assert.equal(bad(`switch (event.key) {\n case "q":\n break;\n}`), 1);
  assert.equal(bad(`if (eventMatchesBinding(e, { key: "k" })) x();`), 1);
  // Allowed shapes.
  assert.equal(bad(`if (event.key === "Escape") close();`), 0);
  assert.equal(bad(`if (event.key !== "Enter" || event.metaKey) return;`), 0);
  assert.equal(bad(`if (event.key === "Tab" && !event.metaKey && !event.ctrlKey) x();`), 0);
  assert.equal(bad(`if (eventMatchesShortcut(e, "archive")) run();`), 0);
  assert.equal(bad(`// if (e.key === "j") nope`), 0);
});
