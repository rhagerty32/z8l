import assert from "node:assert/strict";
import test from "node:test";
import { stepMailSurface, type MailSurface } from "./surfaceFocus.ts";

const all: MailSurface[] = ["sidebar", "list", "thread", "inspector"];

test("next surface walks mailbox, list, thread, inspector, then wraps", () => {
  assert.equal(stepMailSurface(all, "sidebar", 1), "list");
  assert.equal(stepMailSurface(all, "list", 1), "thread");
  assert.equal(stepMailSurface(all, "thread", 1), "inspector");
  assert.equal(stepMailSurface(all, "inspector", 1), "sidebar");
});

test("previous surface walks back and wraps", () => {
  assert.equal(stepMailSurface(all, "list", -1), "sidebar");
  assert.equal(stepMailSurface(all, "thread", -1), "list");
  assert.equal(stepMailSurface(all, "inspector", -1), "thread");
  assert.equal(stepMailSurface(all, "sidebar", -1), "inspector");
});

test("with no current surface, next enters the list and previous enters the inspector", () => {
  assert.equal(stepMailSurface(all, null, 1), "list");
  assert.equal(stepMailSurface(all, null, -1), "inspector");
});

test("closed surfaces are skipped", () => {
  const open: MailSurface[] = ["list", "thread"];
  assert.equal(stepMailSurface(open, null, 1), "list");
  assert.equal(stepMailSurface(open, null, -1), "thread");
  assert.equal(stepMailSurface(open, "list", 1), "thread");
  assert.equal(stepMailSurface(open, "thread", 1), "list");
  assert.equal(stepMailSurface(open, "inspector", 1), "list");
});

test("a single surface stays put and an empty set does nothing", () => {
  assert.equal(stepMailSurface(["thread"], null, 1), "thread");
  assert.equal(stepMailSurface(["thread"], "thread", -1), "thread");
  assert.equal(stepMailSurface([], "list", 1), null);
});
