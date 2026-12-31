import assert from "node:assert/strict";
import test from "node:test";
import {
  externallyDeletedLabelIDs,
  gmailLabelsEqual,
  overlayPendingLabels,
  PENDING_LABEL_EDIT_TTL_MS,
  type PendingCreatedLabel,
  type PendingLabelEdit,
} from "./labelPending.js";
import type { GmailLabel, GmailLabelColor } from "./types.js";

function label(id: string, name: string, extra: Partial<GmailLabel> = {}): GmailLabel {
  return { id, name, type: "user", ...extra };
}

test("pending rename/color overlay a stale list, then expire so Gmail wins", () => {
  const renames = new Map<string, PendingLabelEdit<string>>([
    ["Label_1", { value: "New name", at: 1000 }],
  ]);
  const colors = new Map<string, PendingLabelEdit<GmailLabelColor | null>>([
    ["Label_1", { value: null, at: 1000 }],
  ]);
  const listed = [
    label("Label_1", "Old name", { color: { backgroundColor: "#fb4c2f", textColor: "#ffffff" } }),
  ];
  const fresh = overlayPendingLabels(listed, [], renames, colors, new Set(), 2000);
  assert.equal(fresh.labels[0]!.name, "New name");
  assert.equal(fresh.labels[0]!.color, undefined);

  const stale = overlayPendingLabels(
    listed,
    [],
    renames,
    colors,
    new Set(),
    1000 + PENDING_LABEL_EDIT_TTL_MS + 1,
  );
  assert.equal(stale.labels[0]!.name, "Old name");
  assert.equal(stale.labels[0]!.color?.backgroundColor, "#fb4c2f");
  assert.equal(renames.size, 0);
  assert.equal(colors.size, 0);
});

test("confirmed pending edits are dropped", () => {
  const renames = new Map<string, PendingLabelEdit<string>>([
    ["Label_1", { value: "New name", at: 1000 }],
  ]);
  const colors = new Map<string, PendingLabelEdit<GmailLabelColor | null>>([
    ["Label_1", { value: { backgroundColor: "#fb4c2f", textColor: "#ffffff" }, at: 1000 }],
  ]);
  overlayPendingLabels(
    [label("Label_1", "New name", { color: { backgroundColor: "#fb4c2f", textColor: "#ffffff" } })],
    [],
    renames,
    colors,
    new Set(),
    2000,
  );
  assert.equal(renames.size, 0);
  assert.equal(colors.size, 0);
});

test("pending creates survive a stale list, take pending edits, and expire", () => {
  const created: PendingCreatedLabel[] = [{ label: label("Label_9", "Fresh"), at: 1000 }];
  const renames = new Map<string, PendingLabelEdit<string>>([
    ["Label_9", { value: "Fresh renamed", at: 1100 }],
  ]);
  const colors = new Map<string, PendingLabelEdit<GmailLabelColor | null>>([
    ["Label_9", { value: { backgroundColor: "#16a766", textColor: "#ffffff" }, at: 1100 }],
  ]);
  const merged = overlayPendingLabels([], created, renames, colors, new Set(), 2000);
  assert.equal(merged.labels[0]!.name, "Fresh renamed");
  assert.equal(merged.labels[0]!.color?.backgroundColor, "#16a766");
  assert.equal(merged.pendingCreated.length, 1);

  const expired = overlayPendingLabels(
    [],
    created,
    new Map(),
    new Map(),
    new Set(),
    1000 + PENDING_LABEL_EDIT_TTL_MS + 1,
  );
  assert.equal(expired.labels.length, 0);
  assert.equal(expired.pendingCreated.length, 0);

  const deleted = overlayPendingLabels([], created, new Map(), new Map(), new Set(["Label_9"]), 2000);
  assert.equal(deleted.labels.length, 0);
});

test("externally deleted ids and catalog equality include visibility", () => {
  assert.deepEqual(
    externallyDeletedLabelIDs(
      [label("Label_1", "A"), label("Label_2", "B"), label("local-1", "Scratch")],
      [label("Label_2", "B")],
    ),
    ["Label_1"],
  );
  assert.equal(
    gmailLabelsEqual(
      [label("Label_1", "A", { labelListVisibility: "labelHide" })],
      [label("Label_1", "A", { labelListVisibility: "labelShow" })],
    ),
    false,
  );
  assert.equal(gmailLabelsEqual([label("Label_1", "A")], [label("Label_1", "A")]), true);
});
