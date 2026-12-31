import assert from "node:assert/strict";
import test from "node:test";
import { simulatedFrame, simulatedPeerEmails } from "./typingSimulation.ts";

test("simulation picks Dean and Cooper first, at most two typists", () => {
  const names: Record<string, string> = {
    "cooper@spotparking.com": "Cooper Young",
    "dean@spotparking.com": "Dean Smith",
    "a@example.com": "Ada",
  };
  assert.deepEqual(
    simulatedPeerEmails(Object.keys(names), (email) => names[email] ?? email),
    ["dean@spotparking.com", "cooper@spotparking.com"],
  );
  assert.deepEqual(simulatedPeerEmails(["a@example.com"], (email) => email), ["a@example.com"]);
  assert.deepEqual(simulatedPeerEmails([], (email) => email), []);
});

test("simulation frames write rich text, hold, then clear", () => {
  assert.match(simulatedFrame(0, 0), /Hey/);
  assert.match(simulatedFrame(0, 3), /<strong>simulated<\/strong>/);
  assert.match(simulatedFrame(1, 4), /<li>/);
  const cycle = Array.from({ length: 20 }, (_, tick) => simulatedFrame(0, tick));
  assert.ok(cycle.includes(""), "ghost clears between cycles");
});
