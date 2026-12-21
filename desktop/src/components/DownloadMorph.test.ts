// Renders DownloadMorph through react-dom/server. Node runs .ts natively here but
// not .tsx, so this file adds a small loader (same pattern as inviteRow.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { transformSync } from "rolldown/experimental";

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
      const source = readFileSync(fileURLToPath(url), "utf8");
      const out = transformSync(fileURLToPath(url), source, { jsx: { runtime: "automatic" } });
      if (out.errors.length) throw new Error(`${url}: ${out.errors.map((e) => e.message).join("; ")}`);
      return { format: "module", source: out.code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const here = new URL(".", import.meta.url);
const load = async <T>(rel: string): Promise<T> => (await import(pathToFileURL(fileURLToPath(new URL(rel, here))).href)) as T;

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const morph = await load<typeof import("./DownloadMorph.tsx")>("./DownloadMorph.tsx");

function button(phase: "idle" | "saving" | "check" | "finder" | "failed", extra: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(
    createElement(morph.DownloadMorphButton, {
      phase,
      onClick: () => undefined,
      ...extra,
    }),
  );
}

function visibleText(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

test("downloaded preview control is a compact Finder button with a check badge, not a Show in Finder pill", () => {
  const html = button("finder");
  assert.match(html, /aria-label="Show in Finder"/);
  assert.match(html, /title="Show in Finder"/);
  assert.match(html, /is-finder-btn/);
  assert.match(html, /class="dl-finder is-badged"/);
  assert.match(html, /class="dl-finder-badge"/);
  assert.match(html, /data-phase="finder"/);
  assert.equal(visibleText(html), "");
  assert.doesNotMatch(html, />Show in Finder</);
});

test("the check phase is already the compact Finder control", () => {
  const html = button("check");
  assert.match(html, /is-finder-btn/);
  assert.match(html, /aria-label="Show in Finder"/);
  assert.match(html, /class="dl-finder-badge"/);
  assert.doesNotMatch(html, />Show in Finder</);
});

test("idle and failed download controls stay labeled chips", () => {
  const idle = button("idle");
  assert.match(idle, />Download</);
  assert.doesNotMatch(idle, /is-finder-btn/);
  assert.doesNotMatch(idle, /dl-finder-badge/);
  assert.match(idle, /aria-label="Download"/);

  const failed = button("failed");
  assert.match(failed, />Couldn’t download</);
  assert.doesNotMatch(failed, /is-finder-btn/);
});

test("a missing-file title still wins over Show in Finder", () => {
  const html = button("finder", { disabled: true, title: "Not available locally" });
  assert.match(html, /title="Not available locally"/);
  assert.match(html, /aria-label="Show in Finder"/);
});

test("icon morph and menus keep Show in Finder as the accessible name; menus keep the words", () => {
  const icon = renderToStaticMarkup(
    createElement(morph.DownloadIconMorph, {
      className: "hidden-popover-act",
      phase: "finder",
      label: "Invoice.pdf",
      onClick: () => undefined,
    }),
  );
  assert.match(icon, /aria-label="Show in Finder: Invoice.pdf"/);
  assert.match(icon, /title="Show in Finder"/);
  assert.match(icon, /class="dl-finder is-badged"/);

  const menu = renderToStaticMarkup(createElement(morph.DownloadMenuLabel, { phase: "finder" }));
  assert.match(menu, />Show in Finder</);
  assert.doesNotMatch(menu, /is-finder-btn/);
});
