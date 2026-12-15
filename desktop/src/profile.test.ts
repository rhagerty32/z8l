import assert from "node:assert/strict";
import test from "node:test";
import { summarizeProfile, type ProfileSample } from "./profile.ts";

test("the profile report names paint, list work, and Gmail", () => {
  const rows: ProfileSample[] = [
    { at: 1, kind: "nav", name: "sent", ms: 4, detail: "until paint" },
    { at: 2, kind: "nav", name: "primary", ms: 12, detail: "until paint" },
    { at: 3, kind: "list", name: "rebuild", ms: 80, detail: "14000 threads" },
    { at: 4, kind: "list", name: "patch", ms: 0.4, detail: "14000 threads" },
    { at: 5, kind: "forward", name: "scan", ms: 3, detail: "14000 threads" },
    { at: 6, kind: "gmail", name: "sent", ms: 1000, detail: "+20 units over 1s, minute total 40 of 6000. no calls in flight" },
  ];
  const text = summarizeProfile(rows);
  assert.match(text, /Switch paint: 2/);
  assert.match(text, /median 8\.0 ms/);
  assert.match(text, /List rebuild: 1/);
  assert.match(text, /List patch: 1/);
  assert.match(text, /Forward index scan: 1/);
  assert.match(text, /Gmail samples: 1/);
  assert.match(text, /\+20 units/);
});
