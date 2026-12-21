import assert from "node:assert/strict";
import test from "node:test";
import { planListMotion, rowTravel, shouldAnimateListMotion } from "./listMotion.ts";

const H = 64;
const all = (ids: string[]) => new Set(ids);

test("archive: siblings slide up one row, removed row fades travelling with them", () => {
  const plan = planListMotion({
    prevIds: ["a", "b", "c", "d"],
    nextIds: ["a", "c", "d"],
    rendered: all(["a", "c", "d"]),
    prevRendered: all(["a", "b", "c", "d"]),
    rowHeight: H,
  });
  assert.deepEqual(plan.moves, [
    { id: "c", offset: H },
    { id: "d", offset: H },
  ]);
  assert.deepEqual(plan.enters, []);
  assert.deepEqual(plan.exits, [{ id: "b", top: H, travel: -0 }]);
});

test("new mail at top: enters from above, siblings slide down", () => {
  const plan = planListMotion({
    prevIds: ["a", "b"],
    nextIds: ["n", "a", "b"],
    rendered: all(["n", "a", "b"]),
    prevRendered: all(["a", "b"]),
    rowHeight: H,
  });
  assert.deepEqual(plan.enters, [{ id: "n", travel: -40 }]);
  assert.deepEqual(plan.moves, [
    { id: "a", offset: -H },
    { id: "b", offset: -H },
  ]);
});

test("undo restore enters in place with riding travel", () => {
  const plan = planListMotion({
    prevIds: ["a", "c", "d"],
    nextIds: ["a", "b", "c", "d"],
    rendered: all(["a", "b", "c", "d"]),
    prevRendered: all(["a", "c", "d"]),
    rowHeight: H,
  });
  assert.equal(plan.enters.length, 1);
  assert.equal(plan.enters[0]!.id, "b");
  assert.deepEqual(plan.moves, [
    { id: "c", offset: -H },
    { id: "d", offset: -H },
  ]);
});

test("off-window rows do not animate; far moves fade instead of sliding", () => {
  const prev = Array.from({ length: 20 }, (_, i) => `r${i}`);
  const next = ["r19", ...prev.slice(0, 19)];
  const plan = planListMotion({
    prevIds: prev,
    nextIds: next,
    rendered: all(next.slice(0, 5)),
    prevRendered: all(prev.slice(0, 5)),
    rowHeight: H,
  });
  assert.equal(plan.moves.every((m) => Math.abs(m.offset) <= 4 * H), true);
  assert.equal(plan.enters.some((e) => e.id === "r19"), true);
});

test("bulk changes and reduced motion skip animation", () => {
  const prev = Array.from({ length: 60 }, (_, i) => `r${i}`);
  const plan = planListMotion({
    prevIds: prev,
    nextIds: [],
    rendered: new Set(),
    prevRendered: all(prev),
    rowHeight: H,
  });
  assert.equal(shouldAnimateListMotion(plan, false), false);
  assert.equal(shouldAnimateListMotion(planListMotion({
    prevIds: ["a"], nextIds: ["b"], rendered: all(["b"]), prevRendered: all(["a"]), rowHeight: H,
  }), true), false);
  assert.equal(rowTravel(64), 40);
  assert.equal(rowTravel(24), 24);
});
