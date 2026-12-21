import assert from "node:assert/strict";
import test from "node:test";
import {
  PLUGIN_HEADER_IDS,
  mergePluginHeaderOrder,
  movePluginHeader,
  orderedPluginHeaderIds,
  pluginHeaderDropEdge,
  pluginHeaderDropIndex,
  sanitizePluginHeaderOrder,
} from "./pluginHeaderOrder.ts";

test("an empty save keeps Grok, Muse, Slack, Linear, then TickTick", () => {
  assert.deepEqual(orderedPluginHeaderIds([]), [...PLUGIN_HEADER_IDS]);
});

test("a saved order wins and unknown ids are dropped", () => {
  assert.deepEqual(sanitizePluginHeaderOrder(["linear", "nope", "muse", "muse"]), ["linear", "muse"]);
  assert.deepEqual(orderedPluginHeaderIds(["linear", "muse"]), ["linear", "muse", "grok", "slack", "ticktick", "gohighlevel"]);
});

test("moving an icon uses the slot in the visible row", () => {
  assert.deepEqual(movePluginHeader(["grok", "muse", "slack", "linear"], "linear", 0), ["linear", "grok", "muse", "slack"]);
  assert.deepEqual(movePluginHeader(["grok", "muse", "slack"], "grok", 3), ["muse", "slack", "grok"]);
});

test("a hidden plugin keeps its place when the visible icons move", () => {
  assert.deepEqual(mergePluginHeaderOrder(["grok", "muse", "slack", "linear", "ticktick", "gohighlevel"], ["linear", "grok", "muse"]), [
    "linear",
    "ticktick",
    "gohighlevel",
    "grok",
    "muse",
    "slack",
  ]);
});

test("drop index uses the icon midpoint", () => {
  const items = [
    { left: 0, width: 28 },
    { left: 32, width: 28 },
    { left: 64, width: 28 },
  ];
  assert.equal(pluginHeaderDropIndex(items, 10), 0);
  assert.equal(pluginHeaderDropIndex(items, 20), 1);
  assert.equal(pluginHeaderDropIndex(items, 90), 3);
  assert.equal(pluginHeaderDropEdge(0, 3, 0), "before");
  assert.equal(pluginHeaderDropEdge(2, 3, 3), "after");
});
