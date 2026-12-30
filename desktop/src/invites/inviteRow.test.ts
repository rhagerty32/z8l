// Renders real thread rows with an invite through react-dom/server. Node runs .ts natively here but
// not .tsx, so this file adds a small loader: extensionless imports resolve to .ts/.tsx, .tsx is
// transpiled with the bundler's own transform (rolldown, already a Vite dependency), and asset
// imports (`?url`, .css) become stubs.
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

process.env.TZ = "America/Denver";
const here = new URL(".", import.meta.url);
const load = async <T>(rel: string): Promise<T> => (await import(pathToFileURL(fileURLToPath(new URL(rel, here))).href)) as T;

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { ThreadRowBody } = await load<{ ThreadRowBody: (p: Record<string, unknown>) => unknown }>("../components/ThreadRowBody.tsx");
const settings = await load<typeof import("../threadListSettings.ts")>("../threadListSettings.ts");
const rowLayout = await load<typeof import("../threadRowLayout.ts")>("../threadRowLayout.ts");
const access = await load<typeof import("./inviteAccess.ts")>("./inviteAccess.ts");

const START = Date.now() + 2 * 86_400_000;
const invite = (patch = {}) => ({ uid: "u1", title: "Fees & Revenue Share · follow-up", provider: "meet", startMs: START, endMs: START + 45 * 60_000, state: "request", ...patch });

function row(tl: unknown, inv: unknown, wide = false): string {
  const layout = rowLayout.layoutFromThreadList(settings.sanitizeThreadList(tl));
  return renderToStaticMarkup(
    createElement(ThreadRowBody as never, {
      tl,
      layout,
      wide,
      sender: "Carly Ruiz",
      subject: "Fees & Revenue Share · follow-up",
      preview: "Hi all, following up on last week's call.",
      hasPreview: true,
      time: "9:12 AM",
      attachCount: 0,
      messageCount: 1,
      invite: inv,
    }),
  );
}

test("row: the invite time line replaces the preview text; the pill sits with the counts", () => {
  access.setInviteAccessForPreview("events");
  const html = row(settings.THREAD_LIST_PRESETS.classic, invite());
  assert.match(html, /class="tl-preview is-invite"/);
  assert.doesNotMatch(html, /following up on last week/);
  assert.match(html, /class="inv-rw is-meet"/);
  assert.match(html, /meet\.svg/);
  assert.match(html, /class="tl-labels-item"[^]*inv-pill is-rsvp is-meet[^]*RSVP\?/);
  assert.match(html, /aria-label="Google Meet invite, [^"]*reply needed"/);
});

test("row: a plain thread keeps its preview, with no invite markup", () => {
  const html = row(settings.THREAD_LIST_PRESETS.classic, undefined);
  assert.match(html, /following up on last week/);
  assert.doesNotMatch(html, /inv-rw|inv-pill/);
});

test("row: same line count (fixed height) with and without an invite, in every preset", () => {
  for (const [name, preset] of Object.entries(settings.THREAD_LIST_PRESETS)) {
    const lines = (html: string) => (html.match(/class="tl-line[ "]/g) ?? []).length;
    assert.equal(lines(row(preset, invite())), lines(row(preset, undefined)), name);
    assert.equal(lines(row(preset, invite(), true)), lines(row(preset, undefined, true)), `${name} wide`);
  }
});

test("row: no Calendar access keeps the row neutral; canceled strikes the subject", () => {
  access.setInviteAccessForPreview("none");
  const neutral = row(settings.THREAD_LIST_PRESETS.classic, invite());
  assert.doesNotMatch(neutral, /RSVP\?/);
  const canceled = row(settings.THREAD_LIST_PRESETS.classic, invite({ state: "canceled" }));
  assert.match(canceled, /is-invite-canceled/);
  assert.match(canceled, /inv-pill is-canceled[^]*Canceled/);
});

test("row: a moved invite strikes the old time; wide rows show the range and provider", () => {
  access.setInviteAccessForPreview("events");
  const moved = invite({ state: "updated", provider: "teams", prevStartMs: START - 2 * 3_600_000 });
  const html = row(settings.THREAD_LIST_PRESETS.classic, moved);
  assert.match(html, /<s class="inv-rw-old">/);
  assert.match(html, /inv-pill is-updated is-teams[^]*Updated/);
  const wide = row(settings.THREAD_LIST_PRESETS.classic, invite(), true);
  assert.match(wide, /–/);
  assert.match(wide, /inv-rw-where">Google Meet</);
});

test("row: previews off moves the time line next to the pill", () => {
  const tl = { ...settings.THREAD_LIST_PRESETS.compact, preview: 0 };
  const html = row(tl, invite());
  assert.doesNotMatch(html, /tl-preview is-invite/);
  assert.match(html, /class="tl-labels-item"><span class="inv-rw/);
});

test("row: known conflicts turn the pill red", () => {
  access.noteInviteConflict("u1", true);
  assert.match(row(settings.THREAD_LIST_PRESETS.classic, invite()), /inv-pill is-conflict[^]*Conflict/);
  access.noteInviteConflict("u1", false);
  assert.doesNotMatch(row(settings.THREAD_LIST_PRESETS.classic, invite()), /Conflict/);
});

test("row: a spacer splits the lane into left- and right-aligned sides", () => {
  access.setInviteAccessForPreview("events");
  const layout = rowLayout.normalizeThreadRowLayout({
    top: ["avatar", "sender:name", "spacer", "time"],
    middle: ["subject:truncate", "spacer", "labels:chips"],
    bottom: ["preview:1"],
    hidden: ["unreadDot", "attachmentCount", "replyCount", "pinned", "muted", "todoRing"],
  });
  const html = renderToStaticMarkup(
    createElement(ThreadRowBody as never, {
      tl: settings.THREAD_LIST_PRESETS.classic,
      layout,
      wide: false,
      sender: "Dean Smith",
      subject: "Job Description Review",
      preview: "Dec 29 5 PM",
      hasPreview: true,
      time: "Yesterday",
      attachCount: 0,
      messageCount: 1,
      avatar: createElement("span", null, "D"),
      invite: invite({ state: "reply", replyFrom: "Dean Smith", replyPartstat: "accepted" }),
    }),
  );
  // Sender on the left of the split, time on the right; subject left, pill right.
  assert.match(html, /tl-lane-side is-left"[^]*Dean Smith[^]*tl-spacer[^]*tl-lane-side is-right"[^]*Yesterday/);
  assert.match(html, /tl-lane-side is-left"[^]*Job Description Review[^]*tl-spacer[^]*tl-lane-side is-right"[^]*inv-pill is-replied/);
  // The pill keeps its full label for tooltip/aria even when CSS collapses it to the icon.
  assert.match(html, /inv-pill is-replied[^>]*title="Dean accepted"[^>]*aria-label="Dean accepted"/);
  assert.match(html, /inv-pill-label" aria-hidden="true"><span>Dean accepted<\/span>/);
});

test("row CSS: spacer gap collapses first; pill label collapses in narrow lanes", () => {
  const indexCss = readFileSync(fileURLToPath(new URL("../index.css", here)), "utf8");
  const invitesCss = readFileSync(fileURLToPath(new URL("./invites.css", here)), "utf8");
  assert.match(indexCss, /\.tl-spacer\{flex:1 1 0;min-width:0\}/);
  assert.match(indexCss, /\.tl-lane-side\.is-left\{flex:0 1 auto\}/);
  assert.match(indexCss, /\.tl-lane-side\.is-right\{flex:none;margin-left:auto\}/);
  assert.match(invitesCss, /@container \(max-width: 360px\) \{[\s\S]*?\.inv-pill-label \{[^}]*grid-template-columns: 0fr/);
  assert.match(invitesCss, /\.inv-pill-label \{[^}]*transition: grid-template-columns 180ms/);
});
