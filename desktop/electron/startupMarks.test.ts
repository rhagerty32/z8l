import assert from "node:assert/strict";
import test from "node:test";
import { createStartupTimer } from "./startupMarks.js";

test("summary reports totals and per-phase deltas", () => {
  let now = 1000;
  const lines: string[] = [];
  const timer = createStartupTimer({ now: () => now, log: (line) => lines.push(line) });
  timer.mark("when-ready");
  now += 42;
  timer.mark("window-created");
  now += 130;
  timer.mark("restore-done");
  assert.equal(
    timer.summary(),
    "when-ready 0ms · window-created 42ms (+42) · restore-done 172ms (+130)",
  );
  timer.report();
  assert.deepEqual(lines, [
    "[z8l startup] when-ready 0ms · window-created 42ms (+42) · restore-done 172ms (+130)",
  ]);
});

test("an empty timer reports nothing", () => {
  const lines: string[] = [];
  const timer = createStartupTimer({ log: (line) => lines.push(line) });
  assert.equal(timer.summary(), "");
  timer.report();
  assert.deepEqual(lines, []);
});
