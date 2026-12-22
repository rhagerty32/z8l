import assert from "node:assert/strict";
import test from "node:test";
import { deltaNeedsFullApply, deltaRenamesLabels } from "./deltaApply.ts";

test("a routine delta applies incrementally while a send is pending", () => {
  assert.equal(
    deltaNeedsFullApply({
      stateShowsMail: true,
      deltaShowsMail: true,
    }),
    false,
  );
});

test("a label catalog update without renamed ids stays incremental", () => {
  assert.equal(
    deltaNeedsFullApply({
      stateShowsMail: true,
      deltaShowsMail: true,
      renamedLabelIDs: {},
    }),
    false,
  );
  assert.equal(deltaRenamesLabels({ gmailLabels: [] }, {}), false);
});

test("full rebuild is required for sign-in, focus, or a label rename", () => {
  assert.equal(deltaNeedsFullApply({ stateShowsMail: false, deltaShowsMail: true }), true);
  assert.equal(deltaNeedsFullApply({ stateShowsMail: true, deltaShowsMail: false }), true);
  assert.equal(
    deltaNeedsFullApply({
      stateShowsMail: true,
      deltaShowsMail: true,
      focusConversationID: "thread-1",
    }),
    true,
  );
  assert.equal(
    deltaNeedsFullApply({
      stateShowsMail: true,
      deltaShowsMail: true,
      renamedLabelIDs: { Label_1: "Label_2" },
    }),
    true,
  );
  assert.equal(deltaRenamesLabels({ gmailLabels: [{ id: "Label_2", name: "B", type: "user" }] }, { Label_1: "Label_2" }), true);
});
