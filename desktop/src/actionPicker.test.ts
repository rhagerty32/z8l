import assert from "node:assert/strict";
import test from "node:test";
import {
  labelDelta,
  labelPickerOptions,
  movePickerOptions,
  pickerKeyAction,
  sameLabelSet,
  snoozePickerOptions,
  stepPickerIndex,
} from "./actionPicker.ts";

const now = new Date(2026, 9, 20, 15, 0, 0);

test("arrows move inside the filter and j/k move until you type", () => {
  const empty = { query: "", mode: "label" as const, activeKind: "option" as const };
  assert.equal(pickerKeyAction("ArrowDown", {}, empty), "move-next");
  assert.equal(pickerKeyAction("ArrowUp", {}, empty), "move-prev");
  assert.equal(pickerKeyAction("j", {}, empty), "move-next");
  assert.equal(pickerKeyAction("k", {}, empty), "move-prev");
  assert.equal(pickerKeyAction("j", {}, { ...empty, query: "in" }), null);
  assert.equal(pickerKeyAction("Enter", {}, empty), "apply");
  assert.equal(pickerKeyAction("Escape", {}, empty), "close");
  assert.equal(pickerKeyAction(" ", {}, empty), "toggle");
  assert.equal(pickerKeyAction("x", {}, empty), "toggle");
  assert.equal(pickerKeyAction("x", {}, { ...empty, query: "ta" }), null);
  assert.equal(pickerKeyAction(" ", {}, { query: "", mode: "single", activeKind: "option" }), null);
  assert.equal(stepPickerIndex(3, 2, 1), 0);
  assert.equal(stepPickerIndex(3, 0, -1), 2);
});

test("label options toggle, filter, and offer create when nothing matches", () => {
  const labels = [
    { id: "invoices", name: "Invoices" },
    { id: "work", name: "Work" },
  ];
  const selected = new Set(["work"]);
  assert.deepEqual(
    labelPickerOptions(labels, selected, "").map((row) => [row.label, row.checked]),
    [
      ["Invoices", false],
      ["Work", true],
    ],
  );
  assert.deepEqual(
    labelPickerOptions(labels, selected, "inv").map((row) => row.id),
    ["invoices"],
  );
  const created = labelPickerOptions(labels, selected, "Travel");
  assert.equal(created.length, 1);
  assert.equal(created[0]?.kind, "create");
  assert.equal(created[0]?.label, "Create “Travel”");
  assert.equal(labelPickerOptions(labels, selected, "work")[0]?.kind, "option");
  // z8l system labels never appear in the manual picker.
  const withSystem = [...labels, { id: "todo", name: "z8l/To do" }, { id: "snoozed", name: "z8l/Snoozed" }];
  assert.deepEqual(labelPickerOptions(withSystem, selected, "").map((row) => row.id), ["invoices", "work"]);
  assert.deepEqual(labelPickerOptions(withSystem, selected, "z8l/to").map((row) => row.id), []);
});

test("label edits are the add and remove delta", () => {
  assert.deepEqual(labelDelta(["a", "b"], ["b", "c"]), { add: ["c"], remove: ["a"] });
  assert.equal(sameLabelSet(["a", "b"], ["b", "a"]), true);
  assert.equal(sameLabelSet(["a"], ["a", "b"]), false);
});

test("snooze options accept a typed time and still filter presets", () => {
  const presets = [
    { id: "tomorrow-morning", label: "Tomorrow morning", hint: "Wed 8:00 AM" },
    { id: "in-1-hour", label: "In 1 hour", hint: "Tue 4:00 PM" },
  ];
  const typed = snoozePickerOptions(presets, "2h", now, false);
  assert.equal(typed[0]?.kind, "typed");
  assert.equal(typed[0]?.label, "In 2 hours");
  assert.equal(typed.length, 1);

  const filtered = snoozePickerOptions(presets, "tomorrow", now, true);
  assert.equal(filtered[0]?.kind, "typed");
  assert.equal(filtered.some((row) => row.id === "tomorrow-morning"), true);
  assert.equal(filtered.some((row) => row.id === "in-1-hour"), false);
  assert.equal(snoozePickerOptions(presets, "", now, true)[0]?.kind, "wake");
});

test("move options filter folders and mark the current one", () => {
  const folders = [
    { id: "inbox", label: "Inbox" },
    { id: "archive", label: "Archive" },
    { id: "spam", label: "Spam" },
    { id: "trash", label: "Trash" },
  ];
  const rows = movePickerOptions(folders, "inbox", "a");
  assert.deepEqual(
    rows.map((row) => row.label),
    ["Archive", "Spam", "Trash"],
  );
  assert.equal(movePickerOptions(folders, "spam", "")[2]?.hint, "Here");
});
