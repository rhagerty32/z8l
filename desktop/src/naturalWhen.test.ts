import assert from "node:assert/strict";
import test from "node:test";
import { parseNaturalWhen } from "./naturalWhen.ts";

const now = new Date(2026, 9, 20, 15, 0, 0);

test("natural times cover tomorrow, hours, and weekday clocks", () => {
  const tomorrow = parseNaturalWhen("tomorrow", now);
  assert.equal(tomorrow?.label, "Tomorrow");
  assert.equal(tomorrow?.at.getDate(), 21);
  assert.equal(tomorrow?.at.getHours(), 8);

  const hours = parseNaturalWhen("2h", now);
  assert.equal(hours?.label, "In 2 hours");
  assert.equal(hours?.at.getTime(), now.getTime() + 2 * 3_600_000);

  const spaced = parseNaturalWhen("in 30 min", now);
  assert.equal(spaced?.label, "In 30 minutes");

  const monday = parseNaturalWhen("mon 9am", now);
  assert.equal(monday?.at.getDay(), 1);
  assert.equal(monday?.at.getHours(), 9);
  assert.equal(monday?.at.getDate(), 26);

  const afternoon = parseNaturalWhen("tomorrow 3:30pm", now);
  assert.equal(afternoon?.at.getDate(), 21);
  assert.equal(afternoon?.at.getHours(), 15);
  assert.equal(afternoon?.at.getMinutes(), 30);
});

test("a clock that already passed moves to the next day", () => {
  const morning = parseNaturalWhen("9am", now);
  assert.equal(morning?.at.getDate(), 21);
  assert.equal(morning?.at.getHours(), 9);

  const evening = parseNaturalWhen("5pm", now);
  assert.equal(evening?.at.getDate(), 20);
  assert.equal(evening?.at.getHours(), 17);
});

test("phrases that are not times stay empty", () => {
  assert.equal(parseNaturalWhen("", now), null);
  assert.equal(parseNaturalWhen("hello", now), null);
  assert.equal(parseNaturalWhen("0h", now), null);
  assert.equal(parseNaturalWhen("9", now), null);
});
