import assert from "node:assert/strict";
import test from "node:test";
import { track } from "./analytics.ts";

type Call = { event: string; props?: Record<string, unknown> };

function stubWindow(calls: Call[]) {
  (globalThis as { window?: unknown }).window = {
    z8l: {
      analyticsCapture: (event: string, props?: Record<string, unknown>) => {
        calls.push({ event, props });
      },
    },
  };
}

test("track forwards allowlisted props and drops content-bearing keys and values", () => {
  const calls: Call[] = [];
  stubWindow(calls);
  track("settings_opened", {
    screen: "general",
    // None of these may ever leave the renderer.
    query: "secret search",
    subject: "secret subject",
    email: "a@example.com",
    section: "general",
  } as Record<string, string>);
  track("search_performed", { source: "gmail", result_count: 3, result: "has spaces" });
  // Events main does not allowlist are dropped here too.
  track("todo_toggled", { feature: "todo" });
  assert.deepEqual(calls, [
    { event: "settings_opened", props: { screen: "general" } },
    { event: "search_performed", props: { source: "gmail", result_count: 3 } },
  ]);
});

test("track is a no-op without the bridge and never throws", () => {
  (globalThis as { window?: unknown }).window = {};
  track("settings_opened", { screen: "general" });
  (globalThis as { window?: unknown }).window = {
    z8l: {
      analyticsCapture: () => {
        throw new Error("bridge down");
      },
    },
  };
  track("settings_opened", { screen: "general" });
});

test("high-frequency events coalesce: leading sends, repeats collapse to one trailing", async () => {
  const calls: Call[] = [];
  stubWindow(calls);
  track("screen_viewed", { screen: "mailbox_sent" });
  track("screen_viewed", { screen: "mailbox_drafts" });
  track("screen_viewed", { screen: "todo" });
  // A different feature is not merged into the screen coalescing.
  track("feature_used", { feature: "todo", result: "added" });
  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.props?.screen, "mailbox_sent");
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(calls.length, 3);
  assert.equal(calls[2]?.props?.screen, "todo");
});
