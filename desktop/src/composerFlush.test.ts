import assert from "node:assert/strict";
import test from "node:test";
import { cancelComposerFlushes, flushComposers, registerComposerFlush } from "./composerFlush.ts";

test("flush and cancel reach registered composers until unregistered", () => {
  const seen: string[] = [];
  const offA = registerComposerFlush({ flush: () => seen.push("a-flush"), cancel: () => seen.push("a-cancel") });
  registerComposerFlush({ flush: () => seen.push("b-flush"), cancel: () => seen.push("b-cancel") });
  flushComposers();
  offA();
  cancelComposerFlushes();
  assert.deepEqual(seen, ["a-flush", "b-flush", "b-cancel"]);
});
