import assert from "node:assert/strict";
import test from "node:test";
import { createKeyedMemo, createLastValueMemo, sameInputs } from "./memoInputs.ts";

test("sameInputs compares by reference", () => {
  const a = [1];
  assert.equal(sameInputs([a, 2], [a, 2]), true);
  assert.equal(sameInputs([a, 2], [[1], 2]), false);
  assert.equal(sameInputs([1], [1, 2]), false);
  assert.equal(sameInputs([NaN], [NaN]), true);
});

test("last value memo recomputes only when an input changes", () => {
  const memo = createLastValueMemo<number[]>();
  const conversations = [{ id: "a" }, { id: "b" }];
  const messages = {};
  let runs = 0;
  const compute = () => {
    runs += 1;
    return [1, 2, 3];
  };
  const first = memo.get([conversations, messages, "inbox"], compute);
  const second = memo.get([conversations, messages, "inbox"], compute);
  assert.equal(runs, 1);
  assert.equal(second, first, "same array, so memoized children see the same props");
  const third = memo.get([[...conversations], messages, "inbox"], compute);
  assert.equal(runs, 2);
  assert.notEqual(third, first);
  memo.get([[...conversations], messages, "archive"], compute);
  assert.equal(runs, 3);
  assert.deepEqual(memo.stats, { computed: 3, reused: 1 });
});

test("keyed memo shares one input set and drops every answer when it changes", () => {
  const memo = createKeyedMemo<number>();
  const inputs = [{}, {}] as const;
  let runs = 0;
  const count = (n: number) => () => {
    runs += 1;
    return n;
  };
  assert.equal(memo.get(inputs, "unread|inbox", count(4)), 4);
  assert.equal(memo.get(inputs, "unread|inbox", count(99)), 4);
  assert.equal(memo.get(inputs, "scheduled", count(2)), 2);
  assert.equal(runs, 2);
  assert.equal(memo.get([{}, {}], "unread|inbox", count(5)), 5);
  assert.equal(runs, 3);
  memo.reset();
  assert.equal(memo.get(inputs, "scheduled", count(7)), 7);
});
