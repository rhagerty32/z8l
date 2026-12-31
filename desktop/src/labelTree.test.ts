import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLabelTree,
  canNestLabel,
  canonicalLabelName,
  descendantLabels,
  flattenLabelTree,
  isSystemLabelPath,
  joinLabelPath,
  labelDisplayPath,
  labelLeaf,
  labelParentName,
  labelPath,
  missingAncestorNames,
  nestLabelName,
  renameCascade,
  siblingLabelName,
} from "./labelTree.ts";

type Label = { id: string; name: string };

function label(id: string, name: string): Label {
  return { id, name };
}

test("labelPath splits nested Gmail names on slashes", () => {
  assert.deepEqual(labelPath("Work"), ["Work"]);
  assert.deepEqual(labelPath("Work/Clients"), ["Work", "Clients"]);
  assert.deepEqual(labelPath("Work/Clients/Q4"), ["Work", "Clients", "Q4"]);
});

test("labelLeaf returns the last path segment", () => {
  assert.equal(labelLeaf("Work"), "Work");
  assert.equal(labelLeaf("Work/Clients"), "Clients");
  assert.equal(labelLeaf("Work/Clients/Q4"), "Q4");
});

test("labelParentName returns the parent path or null at the root", () => {
  assert.equal(labelParentName("Work"), null);
  assert.equal(labelParentName("Work/Clients"), "Work");
  assert.equal(labelParentName("Work/Clients/Q4"), "Work/Clients");
});

test("joinLabelPath rebuilds a slash name from parts", () => {
  assert.equal(joinLabelPath(["Work"]), "Work");
  assert.equal(joinLabelPath(["Work", "Clients"]), "Work/Clients");
  assert.equal(joinLabelPath(["Work", "Clients", "Q4"]), "Work/Clients/Q4");
});

test("labelDisplayPath joins segments with a spaced single-angle quote", () => {
  assert.equal(labelDisplayPath("Work"), "Work");
  assert.equal(labelDisplayPath("Work/Clients"), "Work › Clients");
  assert.equal(labelDisplayPath("Work/Clients/Q4"), "Work › Clients › Q4");
});

test("isSystemLabelPath matches z8l/ after trim, case insensitive", () => {
  assert.equal(isSystemLabelPath("z8l/To do"), true);
  assert.equal(isSystemLabelPath("  Z8L/Snoozed  "), true);
  assert.equal(isSystemLabelPath("z8l/Muted"), true);
  assert.equal(isSystemLabelPath("Work"), false);
  assert.equal(isSystemLabelPath("z8l"), false);
  assert.equal(isSystemLabelPath("Inbox/z8l/To do"), false);
});

test("buildLabelTree nests children under existing parents and sorts siblings", () => {
  const tree = buildLabelTree([
    label("c", "Work/Clients"),
    label("a", "Personal"),
    label("w", "Work"),
    label("q", "Work/Clients/Q4"),
    label("b", "Archive"),
  ]);

  assert.deepEqual(
    tree.map((node) => node.label.name),
    ["Archive", "Personal", "Work"],
  );
  assert.equal(tree[2]!.depth, 0);
  assert.deepEqual(
    tree[2]!.children.map((node) => node.label.name),
    ["Work/Clients"],
  );
  assert.equal(tree[2]!.children[0]!.depth, 1);
  assert.equal(tree[2]!.children[0]!.children[0]!.label.name, "Work/Clients/Q4");
  assert.equal(tree[2]!.children[0]!.children[0]!.depth, 2);
});

test("buildLabelTree skips z8l/ system labels", () => {
  const tree = buildLabelTree([
    label("w", "Work"),
    label("s", "z8l/Snoozed"),
    label("t", "Z8L/To do"),
    label("m", "  z8l/Muted  "),
  ]);
  assert.deepEqual(
    tree.map((node) => node.label.name),
    ["Work"],
  );
});

test("buildLabelTree puts a child at the root when its parent name is missing", () => {
  const tree = buildLabelTree([
    label("q", "Work/Clients/Q4"),
    label("c", "Work/Clients"),
    label("p", "Personal"),
  ]);

  assert.deepEqual(
    tree.map((node) => node.label.name),
    ["Personal", "Work/Clients"],
  );
  assert.equal(tree[1]!.depth, 0);
  assert.equal(tree[1]!.children[0]!.label.name, "Work/Clients/Q4");
  assert.equal(tree[1]!.children[0]!.depth, 1);
});

test("buildLabelTree sorts siblings with localeCompare base sensitivity", () => {
  const tree = buildLabelTree([
    label("b", "beta"),
    label("a", "Alpha"),
    label("c", "charlie"),
  ]);
  assert.deepEqual(
    tree.map((node) => node.label.name),
    ["Alpha", "beta", "charlie"],
  );
});

test("flattenLabelTree walks depth-first and skips children of collapsed ids", () => {
  const tree = buildLabelTree([
    label("w", "Work"),
    label("c", "Work/Clients"),
    label("q", "Work/Clients/Q4"),
    label("p", "Personal"),
  ]);

  const open = flattenLabelTree(tree, new Set());
  assert.deepEqual(
    open.map((row) => [row.label.name, row.depth, row.hasChildren]),
    [
      ["Personal", 0, false],
      ["Work", 0, true],
      ["Work/Clients", 1, true],
      ["Work/Clients/Q4", 2, false],
    ],
  );

  const collapsedWork = flattenLabelTree(tree, new Set(["w"]));
  assert.deepEqual(
    collapsedWork.map((row) => [row.label.name, row.depth, row.hasChildren]),
    [
      ["Personal", 0, false],
      ["Work", 0, true],
    ],
  );

  const collapsedClients = flattenLabelTree(tree, new Set(["c"]));
  assert.deepEqual(
    collapsedClients.map((row) => row.label.name),
    ["Personal", "Work", "Work/Clients"],
  );
});

test("descendantLabels returns names that continue with a slash rest", () => {
  const labels = [
    label("w", "Work"),
    label("c", "Work/Clients"),
    label("q", "Work/Clients/Q4"),
    label("o", "Workshop"),
    label("p", "Personal"),
  ];
  assert.deepEqual(
    descendantLabels("Work", labels).map((item) => item.name),
    ["Work/Clients", "Work/Clients/Q4"],
  );
  assert.deepEqual(
    descendantLabels("Work/Clients", labels).map((item) => item.name),
    ["Work/Clients/Q4"],
  );
  assert.deepEqual(descendantLabels("Personal", labels), []);
});

test("canNestLabel allows a root move and nesting under another label", () => {
  assert.equal(canNestLabel("Work/Clients", null), true);
  assert.equal(canNestLabel("Work/Clients", "Personal"), true);
  assert.equal(canNestLabel("Clients", "Work"), true);
});

test("canNestLabel refuses z8l/, self, and descendants", () => {
  assert.equal(canNestLabel("z8l/Snoozed", null), false);
  assert.equal(canNestLabel("  Z8L/To do  ", "Work"), false);
  assert.equal(canNestLabel("Work", "z8l/Muted"), false);
  assert.equal(canNestLabel("Work", "Work"), false);
  assert.equal(canNestLabel("Work", "Work/Clients"), false);
  assert.equal(canNestLabel("Work", "Work/Clients/Q4"), false);
  assert.equal(canNestLabel("Work/Clients", "Work/Clients"), false);
});

test("nestLabelName keeps the drag leaf under the target or at the root", () => {
  assert.equal(nestLabelName("Work/Clients", "Personal"), "Personal/Clients");
  assert.equal(nestLabelName("Work/Clients", null), "Clients");
  assert.equal(nestLabelName("Clients", "Work"), "Work/Clients");
  assert.equal(nestLabelName("Inbox", null), "Inbox");
});

test("siblingLabelName keeps the drag leaf under the sibling parent", () => {
  assert.equal(siblingLabelName("Personal/Notes", "Work/Clients"), "Work/Notes");
  assert.equal(siblingLabelName("Notes", "Work"), "Notes");
  assert.equal(siblingLabelName("Work/Clients/Q4", "Personal"), "Q4");
});

test("renameCascade rewrites the label and descendants parent first", () => {
  const labels = [
    label("q", "Work/Clients/Q4"),
    label("w", "Work"),
    label("c", "Work/Clients"),
    label("p", "Personal"),
    label("o", "Workshop"),
  ];
  assert.deepEqual(renameCascade("Work", "Office", labels), [
    { id: "w", name: "Office" },
    { id: "c", name: "Office/Clients" },
    { id: "q", name: "Office/Clients/Q4" },
  ]);
  assert.deepEqual(renameCascade("Work/Clients", "Work/Accounts", labels), [
    { id: "c", name: "Work/Accounts" },
    { id: "q", name: "Work/Accounts/Q4" },
  ]);
});

test("missingAncestorNames lists absent parents in parent-first order", () => {
  assert.deepEqual(missingAncestorNames("Work/Clients/Q4", []), ["Work", "Work/Clients"]);
  assert.deepEqual(missingAncestorNames("Work/Clients/Q4", ["Work"]), ["Work/Clients"]);
  assert.deepEqual(missingAncestorNames("Work/Clients/Q4", ["Work", "Work/Clients"]), []);
  assert.deepEqual(missingAncestorNames("Work", []), []);
});

test("missingAncestorNames skips z8l system paths", () => {
  assert.deepEqual(missingAncestorNames("z8l/To do", []), []);
  assert.deepEqual(missingAncestorNames("  Z8L/Snoozed  ", []), []);
});

test("nesting and cascade are case-insensitive but preserve display case", () => {
  const labels = [label("1", "Clients"), label("2", "clients/EPGS"), label("3", "CLIENTS/EPGS/Sub")];
  const tree = buildLabelTree(labels);
  assert.equal(tree.length, 1);
  assert.equal(tree[0]!.children[0]!.label.id, "2");
  assert.equal(tree[0]!.children[0]!.children[0]!.label.id, "3");
  assert.deepEqual(
    descendantLabels("clients", labels).map((item) => item.id),
    ["2", "3"],
  );
  assert.deepEqual(renameCascade("CLIENTS", "Customers", labels), [
    { id: "1", name: "Customers" },
    { id: "2", name: "Customers/EPGS" },
    { id: "3", name: "Customers/EPGS/Sub" },
  ]);
  assert.equal(canonicalLabelName("clients/New", labels), "Clients/New");
  assert.deepEqual(missingAncestorNames("clients/New/Deep", ["Clients"]), ["Clients/New"]);
  assert.equal(canNestLabel("Clients", "clients/EPGS"), false);
});
