import assert from "node:assert/strict";
import test from "node:test";
import { checkPushNames, redactPushNames } from "./pushNames.js";

const TOPIC = "projects/my-z8l-project/topics/z8l-gmail";
const SUB = "projects/my-z8l-project/subscriptions/z8l-gmail-desktop";

test("accepts a valid topic and subscription in the same project, trimming spaces", () => {
  const result = checkPushNames(`  ${TOPIC} `, `${SUB}\n`);
  assert.deepEqual(result, { ok: true, topic: TOPIC, subscription: SUB, project: "my-z8l-project" });
});

test("empty fields say which one is missing", () => {
  const result = checkPushNames("", SUB);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.field, "topic");
    assert.match(result.message, /Enter the topic name/);
  }
  const both = checkPushNames("", "");
  assert.equal(both.ok, false);
  if (!both.ok) assert.equal(both.field, "both");
});

test("swapped fields get a hint, not a generic error", () => {
  const swapped = checkPushNames(SUB, TOPIC);
  assert.equal(swapped.ok, false);
  if (!swapped.ok) {
    assert.equal(swapped.field, "both");
    assert.match(swapped.message, /That is a subscription name/);
    assert.match(swapped.message, /That is a topic name/);
  }
});

test("a short name without projects/ gets the full-name hint", () => {
  const result = checkPushNames("z8l-gmail", SUB);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.field, "topic");
    assert.match(result.message, /full name/);
  }
});

test("rejects other shapes: urls, bad project ids, trailing path", () => {
  for (const bad of [
    "https://console.cloud.google.com/cloudpubsub/topic/detail/z8l-gmail",
    "projects/ABC/topics/z8l-gmail",
    "projects/my-z8l-project/topics/z8l-gmail/extra",
    "projects/my-z8l-project/topics/goog-reserved name",
  ]) {
    assert.equal(checkPushNames(bad, SUB).ok, false, bad);
  }
});

test("topic and subscription must be in the same project", () => {
  const result = checkPushNames(TOPIC, "projects/other-project/subscriptions/z8l-gmail-desktop");
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.message, /same project/i);
});

test("redactPushNames hides project and resource ids in logs", () => {
  const line = `pull failed for ${SUB} on ${TOPIC}`;
  const redacted = redactPushNames(line);
  assert.doesNotMatch(redacted, /my-z8l-project|z8l-gmail/);
  assert.match(redacted, /projects\/…\/subscriptions\/…/);
  assert.match(redacted, /projects\/…\/topics\/…/);
});
