import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeUiSettings } from "./uiSettings.js";

test("ui settings keep z8l localStorage values and drop everything else", () => {
  const clean = sanitizeUiSettings({
    "z8l.integrations": "{\"grokBot\":{}}",
    "z8l-theme": "dark",
    "z8l-empty": "",
    "not-z8l": "no",
    "z8l bad": "no",
    "z8l.nested": { enabled: true },
    "__proto__": "no",
  });
  assert.deepEqual(clean, {
    "z8l.integrations": "{\"grokBot\":{}}",
    "z8l-theme": "dark",
    "z8l-empty": "",
  });
});

test("a missing ui settings blob is empty", () => {
  assert.deepEqual(sanitizeUiSettings(undefined), {});
  assert.deepEqual(sanitizeUiSettings([]), {});
  assert.deepEqual(sanitizeUiSettings("nope"), {});
});
