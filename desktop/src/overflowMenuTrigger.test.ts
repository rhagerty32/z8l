import assert from "node:assert/strict";
import test from "node:test";
import { isOverflowMenuTrigger } from "./overflowMenu.ts";

test("a meatball click is not an outside click", () => {
  assert.equal(isOverflowMenuTrigger(null), false);
  const more = {
    closest(selector: string) {
      return selector.includes("data-row-action='more'") ? this : null;
    },
  };
  assert.equal(isOverflowMenuTrigger(more as unknown as EventTarget), true);
  const row = {
    closest() {
      return null;
    },
  };
  assert.equal(isOverflowMenuTrigger(row as unknown as EventTarget), false);
});
