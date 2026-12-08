import assert from "node:assert/strict";
import test from "node:test";
import {
  INLINE_MIN_PX,
  MOTION,
  brokenImageDetail,
  canRetryImage,
  dataUriByteCount,
  flipTransform,
  flipTransformCss,
  inlineDownloadName,
  inlineImageDate,
  inlineImageFilename,
  inlineImageMeta,
  inlineImageTitle,
  inlineImageType,
  isGenericImageName,
  isInlineImageSrc,
  isOpenableSize,
  isRectVisible,
  linkHost,
  openCurve,
  openImageLabel,
  pagerState,
  stepPager,
  viewerArrowAction,
} from "./inlineImages.ts";

test("openable means at least 48 px on the shorter rendered side", () => {
  assert.equal(INLINE_MIN_PX, 48);
  assert.equal(isOpenableSize(560, 220), true);
  assert.equal(isOpenableSize(48, 48), true);
  assert.equal(isOpenableSize(600, 47.9), false);
  assert.equal(isOpenableSize(32, 400), false);
  assert.equal(isOpenableSize(0, 0), false);
  assert.equal(isOpenableSize(Number.NaN, 200), false);
});

test("inline sources match what the sanitizer lets through", () => {
  assert.equal(isInlineImageSrc("cid:image002.png@01DA"), true);
  assert.equal(isInlineImageSrc("data:image/png;base64,AAAA"), true);
  assert.equal(isInlineImageSrc("data:image/svg+xml;base64,AAAA"), false);
  assert.equal(isInlineImageSrc("blob:file:///abc"), true);
  assert.equal(isInlineImageSrc("z8l-blob://local/abc.png"), true);
  assert.equal(isInlineImageSrc("https://cdn.example.com/a.png"), true);
  assert.equal(isInlineImageSrc("javascript:alert(1)"), false);
  assert.equal(isInlineImageSrc(""), false);
});

test("Outlook names, data URIs and bare words are generic", () => {
  for (const name of ["image001.png", "image12.jpg", "Outlook-abc123.png", "Outlook-Logo.jpg", "data:image/png;base64,AA", "", "image.png", "unnamed.jpg", "photo"]) {
    assert.equal(isGenericImageName(name), true, name);
  }
  for (const name of ["payouts-november.png", "Hotel Alba lobby.jpg", "floorplan_v3.webp"]) {
    assert.equal(isGenericImageName(name), false, name);
  }
});

test("title is the filename when meaningful, otherwise Image from sender", () => {
  assert.equal(inlineImageTitle("payouts-november.png", "Theo Marsh"), "payouts-november.png");
  assert.equal(inlineImageTitle("image002.png", "Theo Marsh"), "Image from Theo Marsh");
  assert.equal(inlineImageTitle("Outlook-x1y2.png", "Theo Marsh"), "Image from Theo Marsh");
  assert.equal(inlineImageTitle(null, "Theo Marsh"), "Image from Theo Marsh");
  assert.equal(inlineImageTitle(null, "  "), "Inline image");
});

test("filename comes from the cid, a remote path, or a file-like alt", () => {
  assert.equal(inlineImageFilename("cid:image002.png@01DA2B.3C"), "image002.png");
  assert.equal(inlineImageFilename("https://cdn.example.com/u/payouts%20nov.png?w=600"), "payouts nov.png");
  assert.equal(inlineImageFilename("https://cdn.example.com/render?id=4"), null);
  assert.equal(inlineImageFilename("data:image/png;base64,AAAA", "floorplan.png"), "floorplan.png");
  assert.equal(inlineImageFilename("data:image/png;base64,AAAA", "A chart"), null);
});

test("type, size and meta line", () => {
  assert.equal(inlineImageType("data:image/png;base64,AAAA"), "PNG");
  assert.equal(inlineImageType("data:image/jpeg;base64,AAAA"), "JPEG");
  assert.equal(inlineImageType("https://x.test/a/photo.jpg"), "JPEG");
  assert.equal(inlineImageType("z8l-blob://local/abc.webp", null), null);
  // 8 base64 chars = 6 bytes, minus padding.
  assert.equal(dataUriByteCount("data:image/png;base64,AAAAAA=="), 4);
  assert.equal(dataUriByteCount("https://x.test/a.png"), null);
  const big = "data:image/png;base64," + "A".repeat(131072);
  assert.equal(dataUriByteCount(big), 98304);
  assert.equal(
    inlineImageMeta({ type: "PNG", width: 2240, height: 880, bytes: 98304, date: "Dec 7, 12:54 PM" }),
    "PNG · 2240 × 880 · 96 KB · Dec 7, 12:54 PM",
  );
  assert.equal(inlineImageMeta({ type: "PNG", width: 0, height: 0, bytes: null, date: null }), "PNG");
  assert.equal(inlineImageDate("2026-12-07T19:54:00Z", "en-US", "America/Denver"), "Dec 7, 12:54 PM");
  assert.equal(inlineImageDate("not a date"), null);
});

test("download names stay tidy", () => {
  assert.equal(inlineDownloadName("payouts.png", "payouts.png", "PNG"), "payouts.png");
  assert.equal(inlineDownloadName("image002.png", "Image from Theo Marsh", "PNG"), "Image from Theo Marsh.png");
  assert.equal(inlineDownloadName(null, "Image from A/B: C", "JPEG"), "Image from AB C.jpg");
});

test("link pill host and broken tile detail", () => {
  assert.equal(linkHost("https://www.harborandpine.com/reports?x=1"), "harborandpine.com");
  assert.equal(linkHost("mailto:a@b.c"), null);
  assert.equal(linkHost("not a url"), null);
  assert.equal(brokenImageDetail("cid:image002.png@01DA"), "cid:image002.png · not in this message");
  assert.equal(brokenImageDetail("https://cdn.harborandpine.com/a.png"), "cdn.harborandpine.com");
  assert.equal(canRetryImage("https://cdn.example.com/a.png"), true);
  assert.equal(canRetryImage("cid:image002.png"), false);
  assert.equal(canRetryImage("data:image/png;base64,AA"), false);
});

test("labels name the position only when there are several", () => {
  assert.equal(openImageLabel(0, 2, "Theo Marsh"), "Open image 1 of 2 from Theo Marsh");
  assert.equal(openImageLabel(0, 1, "Theo Marsh"), "Open image from Theo Marsh");
});

test("pager shows with 2+ images, never wraps", () => {
  assert.deepEqual(pagerState(0, 1), { show: false, label: "1 of 1", canPrev: false, canNext: false });
  assert.deepEqual(pagerState(0, 2), { show: true, label: "1 of 2", canPrev: false, canNext: true });
  assert.deepEqual(pagerState(1, 2), { show: true, label: "2 of 2", canPrev: true, canNext: false });
  assert.equal(stepPager(1, 2, 1), 1);
  assert.equal(stepPager(0, 2, -1), 0);
  assert.equal(stepPager(0, 3, 1), 1);
});

test("arrows page with 2+ images and keep moving chips otherwise", () => {
  assert.equal(viewerArrowAction("ArrowLeft", 2), "prev");
  assert.equal(viewerArrowAction("ArrowRight", 3), "next");
  assert.equal(viewerArrowAction("ArrowUp", 3), "chips");
  assert.equal(viewerArrowAction("Home", 3), "chips");
  assert.equal(viewerArrowAction("ArrowRight", 1), "chips");
  assert.equal(viewerArrowAction("Enter", 2), null);
});

test("FLIP puts the fitted picture back over the inline one", () => {
  const inlineRect = { left: 100, top: 300, width: 560, height: 220 };
  const fitted = { left: 80, top: 120, width: 1120, height: 440 };
  assert.deepEqual(flipTransform(inlineRect, fitted), { x: 20, y: 180, sx: 0.5, sy: 0.5 });
  assert.equal(flipTransformCss(inlineRect, fitted), "translate(20px, 180px) scale(0.5, 0.5)");
});

test("fly-back only when the source is mostly on screen", () => {
  const view = { left: 0, top: 50, width: 800, height: 600 };
  assert.equal(isRectVisible({ left: 10, top: 100, width: 200, height: 100 }, view), true);
  assert.equal(isRectVisible({ left: 10, top: 700, width: 200, height: 100 }, view), false);
  assert.equal(isRectVisible({ left: 10, top: 20, width: 200, height: 100 }, view), true);
  assert.equal(isRectVisible({ left: 10, top: -60, width: 200, height: 100 }, view), false);
  assert.equal(isRectVisible({ left: 0, top: 0, width: 0, height: 0 }, view), false);
});

test("motion matches the handoff", () => {
  assert.equal(MOTION.openMs, 240);
  assert.equal(MOTION.closeMs, 200);
  assert.equal(MOTION.ease, "cubic-bezier(.2, 0, 0, 1)");
  // Progress on the open curve: 41% at 40 ms, 73% at 80 ms, 82% at 100 ms, 95% at 160 ms.
  const at = (ms: number) => Math.round(openCurve(ms / MOTION.openMs) * 100);
  assert.ok(Math.abs(at(40) - 41) <= 3, `40ms ${at(40)}`);
  assert.ok(Math.abs(at(80) - 73) <= 3, `80ms ${at(80)}`);
  assert.ok(Math.abs(at(100) - 82) <= 3, `100ms ${at(100)}`);
  assert.ok(Math.abs(at(160) - 95) <= 3, `160ms ${at(160)}`);
});
