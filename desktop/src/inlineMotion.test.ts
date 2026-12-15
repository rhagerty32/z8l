import assert from "node:assert/strict";
import test from "node:test";
import { animateOnce } from "./inlineMotion.ts";
import { MOTION, ghostKeyframes, resizeKeyframes } from "./inlineImages.ts";

function fakeElement() {
  const runs: { options: KeyframeAnimationOptions; cancelled: boolean; finish: () => void; fail: () => void }[] = [];
  const el = {
    animate(_kf: Keyframe[], options: KeyframeAnimationOptions) {
      let finish = () => {};
      let fail = () => {};
      const finished = new Promise<Animation>((resolve, reject) => {
        finish = () => resolve({} as Animation);
        fail = () => reject(new Error("aborted"));
      });
      const run = { options, cancelled: false, finish, fail };
      runs.push(run);
      return { finished, cancel: () => void (run.cancelled = true) };
    },
  };
  return { el: el as unknown as Element, runs };
}

test("animations run with fill both and are cancelled once they finish", async () => {
  const { el, runs } = fakeElement();
  const done = animateOnce(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
  assert.equal(runs[0]!.options.fill, "both");
  assert.equal(runs[0]!.cancelled, false);
  runs[0]!.finish();
  await done;
  assert.equal(runs[0]!.cancelled, true);
});

test("the end keyframe stays after the fill is cancelled", async () => {
  const written: [string, string][] = [];
  const { el, runs } = fakeElement();
  (el as unknown as { style: { setProperty: (name: string, value: string) => void } }).style = {
    setProperty: (name, value) => written.push([name, value]),
  };
  const done = animateOnce(el, [{ opacity: 1 }, { opacity: 0, transform: "scale(0.96)" }], { duration: 120 });
  runs[0]!.finish();
  await done;
  assert.deepEqual(written, [
    ["opacity", "0"],
    ["transform", "scale(0.96)"],
  ]);
  assert.equal(runs[0]!.cancelled, true);
});

test("an interrupted animation is cancelled too, and still resolves", async () => {
  const { el, runs } = fakeElement();
  const done = animateOnce(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
  runs[0]!.fail();
  await done;
  assert.equal(runs[0]!.cancelled, true);
});

test("elements without animate resolve right away", async () => {
  await animateOnce({} as Element, [{ opacity: 0 }], { duration: 1 });
});

test("the flying picture moves its real box, so its corners are 6 px on every frame", () => {
  const from = { left: 636, top: 120, width: 548, height: 215 };
  const to = { left: 85, top: 19, width: 1270, height: 499 };
  const frames = ghostKeyframes(from, to);
  for (const frame of frames) {
    assert.equal(frame.borderRadius, "6px");
    assert.equal(frame.transform, undefined, "no scale, which would shrink the corners");
  }
  assert.deepEqual(frames[0], { left: "636px", top: "120px", width: "548px", height: "215px", borderRadius: "6px" });
  assert.deepEqual(frames[1], { left: "85px", top: "19px", width: "1270px", height: "499px", borderRadius: "6px" });
});

test("paging between different sizes animates the body over 200 ms on the shared curve", () => {
  assert.equal(MOTION.pagerResizeMs, 200);
  assert.equal(MOTION.ease, "cubic-bezier(.2, 0, 0, 1)");
  assert.deepEqual(resizeKeyframes({ width: 1270, height: 499 }, { width: 1270, height: 340 }), [
    { width: "1270px", height: "499px" },
    { width: "1270px", height: "340px" },
  ]);
  assert.deepEqual(resizeKeyframes({ width: 600, height: 300 }, { width: 900, height: 700 }), [
    { width: "600px", height: "300px" },
    { width: "900px", height: "700px" },
  ]);
  assert.equal(resizeKeyframes({ width: 800, height: 400 }, { width: 800.2, height: 400.3 }), null);
});
