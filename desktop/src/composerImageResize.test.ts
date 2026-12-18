import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { pastedImageTag, sanitizePastedHtml } from "./composerPaste.ts";
import {
  applyComposerImageSize,
  composerEditorCap,
  composerImageMaxWidth,
  containComposerImage,
  fitMarkedComposerImage,
  rangeKeepsComposerImage,
  resizeImageBox,
  visibleImageBox,
} from "./composerImageResize.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  HTMLElement: win.HTMLElement,
  HTMLImageElement: win.HTMLImageElement,
  getComputedStyle: win.getComputedStyle.bind(win),
  Node: win.Node,
  DOMParser: win.DOMParser,
});

test("a new photo is marked to fit, and a sized paste keeps its pixels", () => {
  assert.match(pastedImageTag("data:image/png;base64,aaa", "shot"), /data-z8l-fit=""/);
  const sized = sanitizePastedHtml(
    `<img src="data:image/png;base64,aaa" alt="shot" width="180" style="width: 180px; height: 90px">`,
  );
  assert.match(sized, /width="180"/);
  assert.match(sized, /height="90"/);
  assert.doesNotMatch(sized, /data-z8l-fit/);
  const bare = sanitizePastedHtml(`<img src="https://cdn.example/a.png" alt="a">`);
  assert.match(bare, /data-z8l-fit=""/);
});

test("a corner drag keeps the aspect ratio and follows the larger axis", () => {
  assert.deepEqual(
    resizeImageBox({ width: 200, height: 100, handle: "se", dx: 40, dy: 4, maxWidth: 800, maxHeight: 800 }),
    { width: 240, height: 120 },
  );
  assert.deepEqual(
    resizeImageBox({ width: 200, height: 100, handle: "se", dx: 10, dy: 50, maxWidth: 800, maxHeight: 800 }),
    { width: 300, height: 150 },
  );
});

test("an edge drag resizes on that axis and keeps the aspect ratio", () => {
  assert.deepEqual(
    resizeImageBox({ width: 200, height: 100, handle: "w", dx: -40, dy: 0, maxWidth: 800, maxHeight: 800 }),
    { width: 240, height: 120 },
  );
  assert.deepEqual(
    resizeImageBox({ width: 200, height: 100, handle: "n", dx: 0, dy: 20, maxWidth: 800, maxHeight: 800 }),
    { width: 160, height: 80 },
  );
});

test("a drag stops at the editor width and at the minimum size", () => {
  assert.deepEqual(
    resizeImageBox({ width: 200, height: 100, handle: "e", dx: 500, dy: 0, maxWidth: 220, maxHeight: 800 }),
    { width: 220, height: 110 },
  );
  assert.deepEqual(
    resizeImageBox({ width: 200, height: 100, handle: "e", dx: -500, dy: 0, maxWidth: 800, maxHeight: 800 }),
    { width: 96, height: 48 },
  );
});

test("a fitted photo stores the capped size and drops the fit mark", () => {
  const img = document.createElement("img");
  img.setAttribute("data-z8l-fit", "");
  Object.defineProperty(img, "naturalWidth", { value: 4000 });
  Object.defineProperty(img, "naturalHeight", { value: 2000 });
  assert.equal(fitMarkedComposerImage(img, 320), true);
  assert.equal(img.getAttribute("width"), "320");
  assert.equal(img.getAttribute("height"), "160");
  assert.equal(img.getAttribute("data-z8l-fit"), null);
  assert.equal(img.style.width, "320px");
  assert.equal(img.style.height, "auto");
});

test("a tall photo shrinks so it fits the composer height", () => {
  const img = document.createElement("img");
  img.setAttribute("data-z8l-fit", "");
  Object.defineProperty(img, "naturalWidth", { value: 1000 });
  Object.defineProperty(img, "naturalHeight", { value: 2000 });
  assert.equal(fitMarkedComposerImage(img, 500, 400), true);
  assert.equal(img.getAttribute("width"), "200");
  assert.equal(img.getAttribute("height"), "400");
});

test("a photo raises the composer cap, and a text draft stays short", () => {
  const shared = { threadHeight: 800, collapsed: 160, expandedMin: 280, expandedMax: 640 };
  assert.equal(composerEditorCap({ ...shared, expanded: false, hasImage: false }), 160);
  assert.equal(composerEditorCap({ ...shared, expanded: false, hasImage: true }), 496);
  assert.equal(composerEditorCap({ ...shared, expanded: true, hasImage: false }), 496);
  assert.equal(
    composerEditorCap({ ...shared, threadHeight: 2000, expanded: false, hasImage: true }),
    640,
  );
});

test("a photo that spills out of the composer is shrunk to fit", () => {
  const img = document.createElement("img");
  img.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 400, bottom: 900, width: 400, height: 900, x: 0, y: 0, toJSON() {} }) as DOMRect;
  assert.equal(containComposerImage(img, 400, 300), true);
  assert.equal(img.getAttribute("width"), "133");
  assert.equal(img.getAttribute("height"), "300");
  img.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 133, bottom: 300, width: 133, height: 300, x: 0, y: 0, toJSON() {} }) as DOMRect;
  assert.equal(containComposerImage(img, 400, 300), false);
});

test("the resize box stays inside the composer", () => {
  const clip = { left: 20, top: 400, right: 420, bottom: 560 };
  assert.deepEqual(
    visibleImageBox({ left: 20, top: 80, right: 420, bottom: 560 }, clip),
    { left: 20, top: 400, width: 400, height: 160 },
  );
  assert.equal(visibleImageBox({ left: 20, top: 80, right: 420, bottom: 200 }, clip), null);
});

test("a small photo keeps its natural size", () => {
  const img = document.createElement("img");
  img.setAttribute("data-z8l-fit", "");
  Object.defineProperty(img, "naturalWidth", { value: 80 });
  Object.defineProperty(img, "naturalHeight", { value: 40 });
  assert.equal(fitMarkedComposerImage(img, 320), true);
  assert.equal(img.getAttribute("width"), "80");
  assert.equal(img.getAttribute("height"), "40");
});

test("the size helper writes width, height, and a fluid height", () => {
  const img = document.createElement("img");
  applyComposerImageSize(img, 180.4, 90.2);
  assert.equal(img.getAttribute("width"), "180");
  assert.equal(img.getAttribute("height"), "90");
  assert.equal(img.style.maxWidth, "100%");
});

test("a selected photo stays selected, and a text caret does not", () => {
  const root = document.createElement("div");
  root.appendChild(document.createTextNode("Hi"));
  const img = document.createElement("img");
  root.appendChild(img);
  document.body.appendChild(root);
  const selected = document.createRange();
  selected.selectNode(img);
  assert.equal(rangeKeepsComposerImage(selected, img), true);
  const caret = document.createRange();
  caret.setStart(root.firstChild!, 1);
  caret.collapse(true);
  assert.equal(rangeKeepsComposerImage(caret, img), false);
  root.remove();
});

test("the editor content width subtracts horizontal padding", () => {
  const editor = document.createElement("div");
  editor.style.paddingLeft = "12px";
  editor.style.paddingRight = "8px";
  Object.defineProperty(editor, "clientWidth", { value: 340 });
  document.body.appendChild(editor);
  assert.equal(composerImageMaxWidth(editor), 320);
  editor.remove();
});
