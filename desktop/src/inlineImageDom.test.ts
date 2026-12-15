import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  Node: win.Node,
  Element: win.Element,
  HTMLElement: win.HTMLElement,
  HTMLImageElement: win.HTMLImageElement,
});

const {
  clickIntent,
  keyIntent,
  markBroken,
  openableWrappers,
  retryBroken,
  syncInlineImages,
  unwrapInlineImage,
  wrapInlineImage,
} = await import("./inlineImageDom.ts");

type Size = { width: number; height: number; loaded?: boolean };

function body(html: string, sizes: Record<string, Size>) {
  const root = document.createElement("div");
  root.className = "bubble-body is-html";
  root.innerHTML = html;
  document.body.appendChild(root);
  for (const img of Array.from(root.querySelectorAll("img"))) {
    const size = sizes[img.getAttribute("src") ?? ""] ?? { width: 0, height: 0, loaded: false };
    const loaded = size.loaded ?? true;
    Object.defineProperty(img, "complete", { configurable: true, get: () => loaded });
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => (loaded ? size.width * 2 : 0) });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => (loaded ? size.height * 2 : 0) });
  }
  const measure = (img: HTMLImageElement) => sizes[img.getAttribute("src") ?? ""] ?? { width: 0, height: 0 };
  return { root, measure };
}

const A = "data:image/png;base64,AAAA";
const B = "data:image/png;base64,BBBB";
const TINY = "data:image/png;base64,CCCC";

test("openable pictures get a wrapper, a chip and a numbered label; small ones don't", () => {
  const { root, measure } = body(`<p>Hi</p><img src="${A}"><p>and</p><img src="${TINY}"><img src="${B}">`, {
    [A]: { width: 560, height: 220 },
    [B]: { width: 560, height: 160 },
    [TINY]: { width: 40, height: 40 },
  });
  const wrappers = syncInlineImages(root, "Theo Marsh", measure);
  assert.equal(wrappers.length, 2);
  assert.equal(wrappers[0]!.getAttribute("role"), "button");
  assert.equal(wrappers[0]!.getAttribute("tabindex"), "0");
  assert.equal(wrappers[0]!.getAttribute("aria-label"), "Open image 1 of 2 from Theo Marsh");
  assert.equal(wrappers[1]!.getAttribute("aria-label"), "Open image 2 of 2 from Theo Marsh");
  const chip = wrappers[0]!.querySelector("button.inline-img-expand");
  assert.ok(chip);
  assert.equal(chip!.getAttribute("aria-label"), "Open image");
  assert.equal(chip!.getAttribute("tabindex"), "-1");
  const tiny = root.querySelector(`img[src="${TINY}"]`)!;
  assert.equal(tiny.parentElement, root, "the 40 px picture stays unwrapped");
  root.remove();
});

test("wrapping keeps the picture in place and unwrapping restores it", () => {
  const { root } = body(`<p>a</p><img src="${A}"><p>b</p>`, {});
  const img = root.querySelector("img")!;
  const wrapper = wrapInlineImage(img);
  assert.equal(wrapper.previousElementSibling?.textContent, "a");
  assert.equal(wrapper.nextElementSibling?.textContent, "b");
  assert.equal(wrapInlineImage(img), wrapper, "idempotent");
  unwrapInlineImage(wrapper);
  assert.equal(img.parentElement, root);
  assert.equal(img.previousElementSibling?.textContent, "a");
  assert.equal(root.querySelector(".inline-img"), null);
  root.remove();
});

test("a picture that shrinks under 48 px loses its wrapper on the next sync", () => {
  const sizes: Record<string, Size> = { [A]: { width: 560, height: 220 } };
  const { root, measure } = body(`<img src="${A}">`, sizes);
  assert.equal(syncInlineImages(root, "Theo", measure).length, 1);
  sizes[A] = { width: 120, height: 47 };
  assert.equal(syncInlineImages(root, "Theo", measure).length, 0);
  assert.equal(root.querySelector(".inline-img"), null);
  root.remove();
});

test("a picture that hasn't loaded isn't openable yet", () => {
  const { root, measure } = body(`<img src="${A}">`, { [A]: { width: 560, height: 220, loaded: false } });
  Object.defineProperty(root.querySelector("img")!, "naturalWidth", { get: () => 1 });
  assert.equal(syncInlineImages(root, "Theo", measure).length, 0);
  root.remove();
});

test("linked pictures keep the link: a pill with the host, no button role on the wrapper", () => {
  const { root, measure } = body(`<a href="https://www.harborandpine.com/r"><img src="${A}"></a>`, {
    [A]: { width: 560, height: 220 },
  });
  const [wrapper] = syncInlineImages(root, "Theo Marsh", measure);
  assert.ok(wrapper!.classList.contains("is-linked"));
  assert.equal(wrapper!.getAttribute("role"), null);
  assert.equal(wrapper!.getAttribute("tabindex"), null);
  assert.equal(wrapper!.querySelector(".inline-img-link")?.getAttribute("data-host"), "harborandpine.com");
  assert.equal(wrapper!.querySelector(".inline-img-expand")?.getAttribute("aria-label"), "Open image from Theo Marsh");
  // Plain click follows the link; the chip and Option-click open.
  const img = wrapper!.querySelector("img")!;
  assert.equal(clickIntent(img, false), null);
  assert.deepEqual(clickIntent(img, true), { kind: "open", wrapper });
  assert.deepEqual(clickIntent(wrapper!.querySelector(".inline-img-expand svg"), false), { kind: "open", wrapper });
  // Enter follows the link, Option-Enter opens.
  const link = root.querySelector("a")!;
  assert.equal(keyIntent(link, "Enter", false), null);
  assert.equal(keyIntent(link, "Enter", true), wrapper);
  root.remove();
});

test("click and keys on a plain picture open it", () => {
  const { root, measure } = body(`<img src="${A}">`, { [A]: { width: 560, height: 220 } });
  const [wrapper] = syncInlineImages(root, "Theo", measure);
  assert.deepEqual(clickIntent(wrapper!.querySelector("img"), false), { kind: "open", wrapper });
  assert.equal(keyIntent(wrapper!, "Enter", false), wrapper);
  assert.equal(keyIntent(wrapper!, " ", false), wrapper);
  assert.equal(keyIntent(wrapper!, "a", false), null);
  assert.equal(clickIntent(root, false), null);
  root.remove();
});

test("a cid src that already painted is left alone", () => {
  const src = "cid:a399c97f-2809-40c5-b801-ed2ea3ce9654";
  const { root, measure } = body(`<img src="${src}">`, { [src]: { width: 640, height: 360 } });
  assert.equal(syncInlineImages(root, "Ana", measure).length, 1);
  assert.equal(root.querySelector("[data-inline-img-broken]"), null);
  root.remove();
});

test("a cid that isn't in the message becomes the quiet tile, without retry", () => {
  const { root, measure } = body(`<p>x</p><img src="cid:image002.png@01DA"><p>y</p>`, {});
  assert.equal(syncInlineImages(root, "Theo", measure).length, 0);
  const tile = root.querySelector("[data-inline-img-broken]")!;
  assert.ok(tile);
  assert.equal(tile.getAttribute("role"), "img");
  assert.equal(tile.getAttribute("aria-label"), "Image didn’t load. cid:image002.png · not in this message");
  assert.equal(tile.querySelector(".inline-img-broken-text")?.getAttribute("data-detail"), "cid:image002.png · not in this message");
  assert.equal(tile.querySelector("[data-inline-img-retry]"), null);
  assert.equal(tile.textContent, "", "no text nodes, so find and copy skip it");
  assert.equal(root.querySelector("img"), null);
  root.remove();
});

test("a remote picture that fails offers retry, and retry puts it back", () => {
  const src = "https://cdn.harborandpine.com/report.png";
  const { root, measure } = body(`<img src="${src}" alt="Report">`, { [src]: { width: 560, height: 220 } });
  const [wrapper] = syncInlineImages(root, "Theo", measure);
  const img = wrapper!.querySelector("img")!;
  const tile = markBroken(img);
  assert.equal(root.querySelector(".inline-img"), null, "the wrapper goes with the picture");
  assert.equal(tile.querySelector(".inline-img-broken-text")?.getAttribute("data-detail"), "cdn.harborandpine.com");
  const retry = tile.querySelector("[data-inline-img-retry]");
  assert.ok(retry);
  const icon = retry.querySelector("svg")!;
  assert.ok(icon, "retry carries lucide rotate-ccw");
  assert.equal(icon.getAttribute("width"), "12");
  assert.equal(icon.getAttribute("stroke-width"), "1.75");
  assert.equal(icon.querySelector("path")?.getAttribute("d"), "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8");
  assert.deepEqual(clickIntent(retry, false), { kind: "retry", tile });
  const back = retryBroken(tile)!;
  assert.equal(back.getAttribute("src"), src);
  assert.equal(back.getAttribute("alt"), "Report");
  assert.equal(root.querySelector("[data-inline-img-broken]"), null);
  root.remove();
});

test("openable order is DOM order", () => {
  const { root, measure } = body(`<div><img src="${B}"></div><img src="${A}">`, {
    [A]: { width: 560, height: 220 },
    [B]: { width: 300, height: 300 },
  });
  syncInlineImages(root, "Theo", measure);
  const order = openableWrappers(root).map((w) => w.querySelector("img")!.getAttribute("src"));
  assert.deepEqual(order, [B, A]);
  root.remove();
});
