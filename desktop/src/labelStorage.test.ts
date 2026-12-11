import assert from "node:assert/strict";
import test from "node:test";
import { mergeRemoteUserLabels } from "./labelStorage.ts";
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
