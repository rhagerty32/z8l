// Renders the flag submenu and Other prompt through react-dom/server. Node runs .ts
// natively here but not .tsx, so this file adds a small loader (same pattern as inviteRow.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transformSync } from "rolldown/experimental";
import { Window } from "happy-dom";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/\?url$/.test(specifier)) return { url: `data:text/javascript,export default ${JSON.stringify(specifier.replace(/\?url$/, ""))};`, shortCircuit: true };
    if (/\.css$/.test(specifier)) return { url: "data:text/javascript,export {};", shortCircuit: true };
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      for (const ext of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
        const candidate = new URL(specifier + ext, context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const source = readFileSync(fileURLToPath(url), "utf8").replaceAll(
        "import.meta.env.Z8L_UI_PREVIEW === true",
        "false",
      );
      const out = transformSync(fileURLToPath(url), source, { jsx: { runtime: "automatic" } });
      if (out.errors.length) throw new Error(`${url}: ${out.errors.map((e) => e.message).join("; ")}`);
      return { format: "module", source: out.code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  HTMLElement: win.HTMLElement,
  Node: win.Node,
});

const here = new URL(".", import.meta.url);
const load = async <T>(rel: string): Promise<T> => (await import(pathToFileURL(fileURLToPath(new URL(rel, here))).href)) as T;

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { ParserFlagCategoryItems, ParserFlagMenuItems, ParserFlagOtherPromptMarkup } =
  await load<typeof import("./ParserFlagMenu.tsx")>("./ParserFlagMenu.tsx");
const { PARSER_FLAG_CATEGORY_LABELS } = await load<typeof import("../parserFlagCapture.ts")>("../parserFlagCapture.ts");

const noop = () => undefined;

test("the flag submenu trigger uses the native chevron row, not an ellipsis modal opener", () => {
  const html = renderToStaticMarkup(createElement(ParserFlagMenuItems, { onPick: noop }));
  assert.match(html, /Flag parsing issue/);
  assert.doesNotMatch(html, /Flag parsing issue…/);
  assert.match(html, /data-submenu-label="Flag parsing issue"/);
  assert.match(html, /menu-caret/);
});

test("the category list shows What's wrong, 1–6 keycaps, and Flags instantly", () => {
  const html = renderToStaticMarkup(createElement(ParserFlagCategoryItems, { onPick: noop }));
  assert.match(html, /What(?:&#x27;|&apos;|')s wrong/);
  assert.match(html, /Flags instantly/);
  assert.match(html, /parser-flag-foot/);
  for (const [hotkey, label] of [
    ["1", PARSER_FLAG_CATEGORY_LABELS.html],
    ["2", PARSER_FLAG_CATEGORY_LABELS.quote],
    ["3", PARSER_FLAG_CATEGORY_LABELS.signature],
    ["4", PARSER_FLAG_CATEGORY_LABELS.layout],
    ["5", PARSER_FLAG_CATEGORY_LABELS.smart_card],
    ["6", PARSER_FLAG_CATEGORY_LABELS.other],
  ] as const) {
    assert.match(html, new RegExp(`data-menu-hotkey="${hotkey}"`));
    assert.match(html, new RegExp(`aria-keyshortcuts="${hotkey}"`));
    assert.match(html, new RegExp(`shortcut-keycap[^>]*>${hotkey}<`));
    assert.match(html, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.doesNotMatch(html, /Add note/);
  assert.doesNotMatch(html, /Expected \/ correction/);
  assert.doesNotMatch(html, /parser-flag-modal/);
});

test("the Other prompt is a single-line native popover, not the two-paragraph modal", () => {
  const html = renderToStaticMarkup(
    createElement(ParserFlagOtherPromptMarkup, {
      note: "",
      error: null,
      busy: false,
      placed: true,
      onNoteChange: noop,
      onSubmit: noop,
    }),
  );
  assert.match(html, /parser-flag-prompt/);
  assert.match(html, /Describe the parsing issue/);
  assert.match(html, /What(?:&#x27;|&apos;|')s wrong/);
  assert.match(html, /<input/);
  assert.doesNotMatch(html, /<textarea/);
  assert.doesNotMatch(html, /parser-flag-modal/);
  assert.doesNotMatch(html, /Expected \/ correction/);
  assert.doesNotMatch(html, /Flagged ·/);
});

test("Thread and lazy views no longer mount ParserFlagModal", () => {
  const thread = readFileSync(fileURLToPath(new URL("./Thread.tsx", here)), "utf8");
  const lazy = readFileSync(fileURLToPath(new URL("./lazyViews.tsx", here)), "utf8");
  assert.match(thread, /ParserFlagMenuItems/);
  assert.match(thread, /ParserFlagOtherPrompt/);
  assert.doesNotMatch(thread, /ParserFlagModal/);
  assert.doesNotMatch(thread, /Flag parsing issue…/);
  assert.doesNotMatch(lazy, /ParserFlagModal/);
});

test("ForwardedBubble offers the same Flag parsing issue submenu as a regular message", () => {
  const thread = readFileSync(fileURLToPath(new URL("./Thread.tsx", here)), "utf8");
  const start = thread.indexOf("function ForwardedBubble");
  const end = thread.indexOf("function ForwardedRawSheet");
  assert.ok(start >= 0 && end > start, "ForwardedBubble and ForwardedRawSheet must both exist");
  const body = thread.slice(start, end);
  assert.match(body, /ParserFlagMenuItems/);
  assert.match(body, /ParserFlagOtherPrompt/);
  assert.match(body, /captureForwardedParserFlagSnapshot/);
  assert.match(body, /parserFlagNeedsNote/);
  assert.match(body, /commitParserFlag/);
  assert.doesNotMatch(body, /Flag parsing issue…/);
  assert.doesNotMatch(body, /ParserFlagModal/);
});
