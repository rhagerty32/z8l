import assert from "node:assert/strict";
import test from "node:test";
import { startupMark, startupMeasure } from "./startupMarks.ts";

test("marks and measures are namespaced and failure-proof", () => {
  const seen: string[] = [];
  const perf = {
    mark: (name: string) => seen.push(name),
    measure: (name: string, start: string, end: string) => seen.push(`${name} ${start}->${end}`),
  };
  startupMark("boot-start", perf);
  startupMark("shell-ready", perf);
  startupMeasure("boot", "boot-start", "shell-ready", perf);
  assert.deepEqual(seen, ["z8l:boot-start", "z8l:shell-ready", "z8l:boot z8l:boot-start->z8l:shell-ready"]);

  startupMark("x", null);
  startupMeasure("x", "a", "b", null);
  startupMark("x", { mark: () => { throw new Error("nope"); } });
});
