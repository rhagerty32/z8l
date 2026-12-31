import assert from "node:assert/strict";
import test from "node:test";
import { bubbleSurfaceFor, CHAT_BUBBLE_MAX_CHARS } from "./bubbleSurface.ts";

test("short plain mail gets the chat surface", () => {
  assert.equal(bubbleSurfaceFor({ body: "On it — checking now." }), "chat");
  assert.equal(
    bubbleSurfaceFor({ body: "Pushed the label fix.\nCan you sanity-check the thread list?" }),
    "chat",
  );
  assert.equal(bubbleSurfaceFor({ body: "x".repeat(CHAT_BUBBLE_MAX_CHARS) }), "chat");
});

test("long mail stays a flat letter", () => {
  assert.equal(bubbleSurfaceFor({ body: "x".repeat(CHAT_BUBBLE_MAX_CHARS + 1) }), "flat");
  assert.equal(
    bubbleSurfaceFor({ body: Array.from({ length: 8 }, (_, i) => `line ${i}`).join("\n") }),
    "flat",
  );
});

test("rich, card, scheduled, and partial messages never get the chat surface", () => {
  const body = "Short note.";
  assert.equal(bubbleSurfaceFor({ body, rich: true }), "flat");
  assert.equal(bubbleSurfaceFor({ body, card: true }), "flat");
  assert.equal(bubbleSurfaceFor({ body, scheduled: true }), "flat");
  assert.equal(bubbleSurfaceFor({ body, partial: true }), "flat");
  assert.equal(bubbleSurfaceFor({ body: "   " }), "flat");
});

test("documents stay flat: code, tables, and long lists", () => {
  assert.equal(bubbleSurfaceFor({ body: "```\nconst x = 1;\n```" }), "flat");
  assert.equal(bubbleSurfaceFor({ body: "| a | b |\n| c | d |" }), "flat");
  assert.equal(
    bubbleSurfaceFor({ body: "- one\n- two\n- three\n- four" }),
    "flat",
  );
  assert.equal(bubbleSurfaceFor({ body: "- one\n- two" }), "chat");
});
