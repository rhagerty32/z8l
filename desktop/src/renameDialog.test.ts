import assert from "node:assert/strict";
import test from "node:test";
import { renameSurfaceOf } from "./renameDialog.ts";

function el(matches: string[]): HTMLElement {
  return {
    closest(selector: string) {
      const parts = selector.split(",").map((part) => part.trim());
      return parts.some((part) => matches.includes(part)) ? this : null;
    },
  } as HTMLElement;
}

test("rename from a list row stays in the list; a thread heading stays in the thread", () => {
  assert.equal(renameSurfaceOf(el([".conv-row"])), "list");
  assert.equal(renameSurfaceOf(el([".pin-cell"])), "list");
  assert.equal(renameSurfaceOf(el([".thread-heading"])), "thread");
  assert.equal(renameSurfaceOf(el([".thread-more"])), "thread");
});
