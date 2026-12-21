import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The preview overlay must center the card in the window for every
 * attachment type. An implicit auto grid track sizes to the card's
 * max-content — enormous for text/docx/sheet content — so place-items
 * centered inside an oversized track that overflowed right and under
 * the composer. Tracks are explicit minmax(0, 1fr) so the track is
 * the overlay's content box (bottom reserve included when docked).
 */
const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "index.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

function bodiesFor(selector: string): string {
  const out: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of css.matchAll(re)) {
    const selectors = m[1]!.split(",").map((s) => s.trim().replace(/\s+/g, " "));
    if (selectors.includes(selector)) out.push(m[2]!);
  }
  return out.join(";");
}

test("preview overlay tracks are the content box, not card max-content", () => {
  for (const selector of [".attach-preview-overlay", ".attach-preview-overlay.is-docked"]) {
    const body = bodiesFor(selector);
    assert.match(body, /grid-template-columns:\s*minmax\(0,\s*1fr\)/, selector);
    assert.match(body, /grid-template-rows:\s*minmax\(0,\s*1fr\)/, selector);
    assert.match(body, /place-items:\s*center/, selector);
  }
});

test("docked overlay reserves composer+peek height at the bottom", () => {
  const body = bodiesFor(".attach-preview-overlay.is-docked");
  assert.match(body, /padding:[^;]*var\(--preview-reserve-bottom/);
});

test("docked card is capped by the reserved box and can shrink", () => {
  const body = bodiesFor(".attach-preview-overlay.is-docked > .attach-preview-card");
  assert.match(body, /max-height:\s*100%/);
  assert.match(body, /min-width:\s*0/);
  assert.match(body, /box-sizing:\s*border-box/);
});

test("text and docx bodies cap at 760px including padding", () => {
  for (const kind of ["has-text", "has-docx"]) {
    const body = bodiesFor(
      `.attach-preview-overlay.is-docked > .file-preview-card > .attach-preview-body.${kind}`,
    );
    assert.match(body, /width:\s*min\(760px,\s*100%\)/, kind);
    assert.match(body, /box-sizing:\s*border-box/, kind);
    assert.match(body, /min-width:\s*0/, kind);
  }
});
