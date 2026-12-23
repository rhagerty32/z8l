import assert from "node:assert/strict";
import test from "node:test";
import { buildLabelTree, flattenLabelTree } from "./labelTree.ts";
import {
  applyNestedLabelName,
  destinationParentName,
  labelDropHit,
  labelRowDropKind,
  insertDraggedSibling,
  labelsForSettingsTree,
  movedSiblingOrder,
  nextNameForLabelDrop,
  orderLabelTree,
  placeLabelInOrder,
  renamedLabelPath,
  replaceIdsInOrder,
  sanitizeCollapsedLabelIds,
  siblingDropIndex,
  siblingIdsForParent,
} from "./labelNest.ts";

type Label = { id: string; name: string };

function label(id: string, name: string): Label {
  return { id, name };
}

test("sanitizeCollapsedLabelIds keeps unique string ids", () => {
  assert.deepEqual(sanitizeCollapsedLabelIds(["a", "a", "", 2, "b"]), ["a", "b"]);
  assert.deepEqual(sanitizeCollapsedLabelIds(null), []);
});

test("orderLabelTree applies saved order among siblings only", () => {
  const tree = buildLabelTree([
    label("w", "Work"),
    label("c", "Work/Clients"),
    label("n", "Work/Notes"),
    label("p", "Personal"),
  ]);
  const ordered = orderLabelTree(tree, ["p", "w", "n", "c"]);
  assert.deepEqual(
    flattenLabelTree(ordered, new Set()).map((row) => row.label.id),
    ["p", "w", "n", "c"],
  );
});

test("renamedLabelPath edits the leaf and keeps the parent path", () => {
  assert.equal(renamedLabelPath("Work/Clients", "Accounts"), "Work/Accounts");
  assert.equal(renamedLabelPath("Work", "Office"), "Office");
  assert.equal(renamedLabelPath("Work/Clients/Q4", "Q1"), "Work/Clients/Q1");
});

test("labelRowDropKind splits a row into sibling edges and a nest middle", () => {
  assert.equal(labelRowDropKind(100, 24, 102), "before");
  assert.equal(labelRowDropKind(100, 24, 112), "nest");
  assert.equal(labelRowDropKind(100, 24, 122), "after");
});

test("labelDropHit uses the Labels root when the pointer is not on a row", () => {
  const rows = [
    { id: "w", top: 10, height: 24 },
    { id: "p", top: 34, height: 24 },
  ];
  assert.deepEqual(labelDropHit(rows, 20, true), { kind: "root", targetId: null });
  assert.deepEqual(labelDropHit(rows, 22, false), { kind: "nest", targetId: "w" });
  assert.deepEqual(labelDropHit(rows, 11, false), { kind: "sibling", targetId: "w", edge: "before" });
  assert.deepEqual(labelDropHit(rows, 33, false), { kind: "sibling", targetId: "w", edge: "after" });
});

test("nextNameForLabelDrop nests, un-nests, and refuses descendants", () => {
  const labels = [label("w", "Work"), label("c", "Work/Clients"), label("p", "Personal")];
  assert.equal(nextNameForLabelDrop("Personal", { kind: "nest", targetId: "w" }, labels), "Work/Personal");
  assert.equal(nextNameForLabelDrop("Work/Clients", { kind: "root", targetId: null }, labels), "Clients");
  assert.equal(
    nextNameForLabelDrop("Personal", { kind: "sibling", targetId: "c", edge: "before" }, labels),
    "Work/Personal",
  );
  assert.equal(nextNameForLabelDrop("Work", { kind: "nest", targetId: "c" }, labels), null);
  assert.equal(nextNameForLabelDrop("Work", { kind: "sibling", targetId: "c", edge: "after" }, labels), null);
  assert.equal(destinationParentName({ kind: "nest", targetId: "w" }, labels), "Work");
  assert.equal(destinationParentName({ kind: "sibling", targetId: "c", edge: "after" }, labels), "Work");
});

test("sibling reorder stays among the same parent", () => {
  const labels = [label("w", "Work"), label("c", "Work/Clients"), label("n", "Work/Notes"), label("p", "Personal")];
  assert.deepEqual(siblingIdsForParent(labels, "Work"), ["c", "n"]);
  assert.equal(siblingDropIndex(["c", "n"], "n", "c", "before"), 0);
  assert.equal(siblingDropIndex(["c", "n"], "c", "c", "after"), 0);
  assert.deepEqual(movedSiblingOrder(["c", "n"], "n", 0), ["n", "c"]);
  assert.deepEqual(insertDraggedSibling(["c", "n"], "n", "c", "before"), ["n", "c"]);
  assert.deepEqual(placeLabelInOrder(["w", "c", "n", "p"], ["w", "c", "n", "p"], "n", ["n", "c"]), [
    "w",
    "n",
    "c",
    "p",
  ]);
  assert.deepEqual(replaceIdsInOrder(["w", "c", "n", "p"], ["c", "n"], ["n", "c"], ["w", "c", "n", "p"]), [
    "w",
    "n",
    "c",
    "p",
  ]);
});

test("labelsForSettingsTree keeps ancestors of a filter match", () => {
  const labels = [label("w", "Work"), label("c", "Work/Clients"), label("p", "Personal")];
  assert.deepEqual(
    labelsForSettingsTree(labels, "client").map((item) => item.id),
    ["w", "c"],
  );
});

test("applyNestedLabelName creates missing ancestors then falls back to renameUserLabel", async () => {
  const created: string[] = [];
  const renamed: { id: string; name: string }[] = [];
  const labels = [label("c", "Clients")];
  await applyNestedLabelName("c", "Work/Clients", labels, {
    createUserLabel: async (name) => {
      created.push(name);
    },
    renameUserLabel: async (id, name) => {
      renamed.push({ id, name });
    },
  });
  assert.deepEqual(created, ["Work"]);
  assert.deepEqual(renamed, [{ id: "c", name: "Work/Clients" }]);
});

test("applyNestedLabelName calls nestUserLabel when the store action exists", async () => {
  const nested: { id: string; name: string }[] = [];
  await applyNestedLabelName("c", "Work/Clients", [label("c", "Clients"), label("w", "Work")], {
    createUserLabel: async () => {},
    renameUserLabel: async () => {
      throw new Error("rename should not run");
    },
    nestUserLabel: async (id, name) => {
      nested.push({ id, name });
    },
  });
  assert.deepEqual(nested, [{ id: "c", name: "Work/Clients" }]);
});

test("applyNestedLabelName asks the store to rename the parent so descendants cascade", async () => {
  const renamed: { id: string; name: string }[] = [];
  const labels = [label("w", "Work"), label("c", "Work/Clients")];
  await applyNestedLabelName("w", "Office", labels, {
    createUserLabel: async () => {},
    renameUserLabel: async (id, name) => {
      renamed.push({ id, name });
    },
  });
  assert.deepEqual(renamed, [{ id: "w", name: "Office" }]);
});
