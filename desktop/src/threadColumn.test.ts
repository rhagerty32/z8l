import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const emailHtml = readFileSync(join(here, "emailHtml.ts"), "utf8");

function bodiesFor(selector: string): string[] {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of css.matchAll(re)) {
    const selectors = m[1]!.split(",").map((s) => s.trim().replace(/\s+/g, " "));
    if (selectors.includes(selector)) out.push(m[2]!);
  }
  return out;
}

test("the thread and the composer share a reading column", () => {
  assert.match(bodiesFor(".thread-pane").join(";"), /--thread-read:\s*720px/);
  assert.match(bodiesFor('html[data-thread-width="wide"] .thread-pane').join(";"), /--thread-read:\s*1080px/);
  assert.match(bodiesFor('html[data-thread-width="full"] .thread-pane').join(";"), /--thread-read:\s*100%/);
  assert.match(
    bodiesFor('html[data-thread-width="wide"] .hubspot-page-detail.is-crm-email').join(";"),
    /--thread-read:\s*1080px/,
  );
  assert.match(
    bodiesFor('html[data-thread-width="full"] .hubspot-page-detail.is-crm-email').join(";"),
    /--thread-read:\s*100%/,
  );
  assert.match(bodiesFor(".hubspot-page-detail.is-crm-email").join(";"), /--thread-read:\s*720px/);
  assert.match(
    bodiesFor(".hubspot-page-detail.is-crm-email .hubspot-page-detail-body > *").join(";"),
    /max-width:\s*min\(var\(--thread-read\),\s*100%\)/,
  );
  assert.match(bodiesFor(".crm-thread-timeline").join(";"), /width:\s*min\(var\(--thread-read,\s*720px\),\s*100%\)/);
  assert.match(bodiesFor(".thread-scroll-inner").join(";"), /width:\s*min\(var\(--thread-read\),\s*100%\)/);
  assert.match(bodiesFor(".thread-scroll-inner").join(";"), /min-width:\s*0/);
  assert.match(bodiesFor(".thread-scroll-inner").join(";"), /margin-inline:\s*auto/);
  const composer = bodiesFor(".thread-pane > .composer-dock").join(";");
  assert.match(composer, /width:\s*min\(var\(--thread-read\),\s*calc\(100% - 40px\)\)/);
  assert.doesNotMatch(bodiesFor(".thread-scroll-inner").join(";"), /thread-message-nudge/);
  assert.match(composer, /margin-left:\s*auto/);
  assert.match(composer, /margin-right:\s*auto/);
});

test("a wide table stays inside the centered column", () => {
  assert.match(bodiesFor(".thread-pane .bubble-row").join(";"), /max-width:\s*none/);
  assert.match(bodiesFor(".crm-thread-timeline .bubble-row").join(";"), /max-width:\s*none/);
  assert.match(bodiesFor(".thread-pane .bubble-body.is-html table:not(.z8l-grid)").join(";"), /width:\s*100%\s*!important/);
  assert.match(bodiesFor(".crm-thread-timeline .bubble-body.is-html table:not(.z8l-grid)").join(";"), /width:\s*100%\s*!important/);
  assert.match(bodiesFor(".thread-pane .bubble-body.is-html table").join(";"), /max-width:\s*100%/);
  assert.match(bodiesFor(".crm-thread-timeline .bubble-body.is-html table").join(";"), /max-width:\s*100%/);
  assert.match(emailHtml, /max-width", "100%"/);
  const composerBox = bodiesFor(".thread-pane > .composer-dock > .composer-wrap").join(";");
  assert.match(composerBox, /width:\s*100%/);
  assert.match(composerBox, /margin:\s*0;/);
});
