import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CONV_ROW_HEIGHT } from "./listLayout.ts";

const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");

test("the stylesheet's --conv-row-height default matches CONV_ROW_HEIGHT", () => {
  const match = css.match(/--conv-row-height:\s*(\d+)px/);
  assert.ok(match, "index.css declares --conv-row-height");
  assert.equal(Number(match[1]), CONV_ROW_HEIGHT);
});
