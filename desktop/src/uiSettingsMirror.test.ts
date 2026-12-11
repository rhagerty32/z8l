import assert from "node:assert/strict";
import test from "node:test";
import { hydrationPlan, pickUiSettings, sameUiSettings } from "./uiSettingsMirror.ts";

test("a wiped localStorage is filled from the prefs copy", () => {
  const plan = hydrationPlan({}, { "z8l.integrations": "{\"grokBot\":{}}", "z8l-theme": "light" });
  assert.equal(plan.restore, true);
  assert.equal(plan.values["z8l.integrations"], "{\"grokBot\":{}}");
  assert.equal(plan.values["z8l-theme"], "light");
});

test("local settings win, and keys only in prefs stay", () => {
  const plan = hydrationPlan(
    { "z8l-theme": "dark" },
    { "z8l-theme": "light", "z8l.integrations": "{\"grokBot\":{}}" },
  );
  assert.equal(plan.restore, false);
  assert.equal(plan.values["z8l-theme"], "dark");
  assert.equal(plan.values["z8l.integrations"], "{\"grokBot\":{}}");
});

test("nothing saved and nothing local stays empty", () => {
  const plan = hydrationPlan({}, null);
  assert.equal(plan.restore, false);
  assert.deepEqual(plan.values, {});
});

test("prefs keys that are not settings are ignored", () => {
  assert.deepEqual(pickUiSettings({ "z8l-theme": "dark", other: "no" }), { "z8l-theme": "dark" });
  assert.equal(sameUiSettings({ "z8l-theme": "dark" }, { "z8l-theme": "dark" }), true);
  assert.equal(sameUiSettings({ "z8l-theme": "dark" }, {}), false);
});
