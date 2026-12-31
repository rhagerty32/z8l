import assert from "node:assert/strict";
import test from "node:test";
import {
  GMAIL_LABEL_PALETTE,
  mergeRemoteUserLabels,
  normalizeLabelColor,
  normalizeLabelName,
  pruneLabelHotkeys,
  pruneLabelOrder,
  prunePendingLabelEdits,
} from "./labelStorage.ts";
import type { GmailLabel } from "./types.ts";

function label(id: string, name: string, color?: GmailLabel["color"]): GmailLabel {
  return { id, name, type: "user", color };
}

test("a Gmail label missing from the remote catalog is deleted", () => {
  const local = [label("Label_1", "Clients"), label("Label_2", "Trips"), label("local-1", "Scratch")];
  const remote = [label("Label_2", "Trips")];
  const merged = mergeRemoteUserLabels(local, remote);
  assert.deepEqual(
    merged.labels.map((item) => item.id),
    ["local-1", "Label_2"],
  );
});

test("a label deleted in this window stays gone even when a stale catalog still lists it", () => {
  const local = [label("Label_1", "Clients"), label("Label_2", "Trips")];
  const remote = [label("Label_1", "Clients"), label("Label_2", "Trips")];
  const merged = mergeRemoteUserLabels(local, remote, new Set(["Label_1"]));
  assert.deepEqual(
    merged.labels.map((item) => item.id),
    ["Label_2"],
  );
});

test("a device-only label is kept until it matches a Gmail label by name", () => {
  const local = [label("local-9", "Clients", { backgroundColor: "#fb4c2f", textColor: "#ffffff" })];
  const remote = [label("Label_4", "Clients")];
  const merged = mergeRemoteUserLabels(local, remote);
  assert.deepEqual(merged.renamedIDs, { "local-9": "Label_4" });
  assert.equal(merged.labels.length, 1);
  assert.equal(merged.labels[0]!.id, "Label_4");
  assert.equal(merged.labels[0]!.color?.backgroundColor, "#fb4c2f");
});

test("the shipped palette only contains Gmail-allowed colors", () => {
  assert.ok(GMAIL_LABEL_PALETTE.some((color) => color.backgroundColor === "#149e60"));
  assert.ok(!GMAIL_LABEL_PALETTE.some((color) => color.backgroundColor === "#149e5e"));
  assert.deepEqual(normalizeLabelColor({ backgroundColor: "#149e5e", textColor: "#ffffff" }), {
    backgroundColor: "#149e60",
    textColor: "#ffffff",
  });
});

test("a Gmail label whose color was cleared externally stays cleared", () => {
  const local = [label("Label_1", "Clients", { backgroundColor: "#fb4c2f", textColor: "#ffffff" })];
  const remote = [label("Label_1", "Clients")];
  const merged = mergeRemoteUserLabels(local, remote);
  assert.equal(merged.labels[0]!.color, undefined);
});

test("label names normalize segments and reject reserved names", () => {
  assert.equal(normalizeLabelName(" Clients / EPGS "), "Clients/EPGS");
  assert.throws(() => normalizeLabelName("Clients//EPGS"), /empty part/);
  assert.throws(() => normalizeLabelName("Trash"), /reserved by Gmail/);
});

test("stale hotkeys, order entries, and pending edits are pruned", () => {
  const labels = [label("Label_1", "Clients")];
  assert.deepEqual(
    Object.keys(pruneLabelHotkeys({ Label_1: { key: "c" }, Label_9: { key: "x" } }, labels)),
    ["Label_1"],
  );
  assert.deepEqual(pruneLabelOrder(["Label_9", "Label_1"], labels), ["Label_1"]);
  const pending = new Map([["Label_1", { value: "New", at: 0 }]]);
  prunePendingLabelEdits(pending, 10 * 60 * 1000);
  assert.equal(pending.size, 0);
});
