import assert from "node:assert/strict";
import test from "node:test";
import { authDonePage } from "./authPage.js";

test("the OAuth done page tries to close the tab and keeps a fallback", () => {
  const html = authDonePage("All set");
  assert.match(html, /Returning to z8l/);
  assert.match(html, /window\.close\(\)/);
  assert.match(html, /You can close this tab and return to z8l/);
  assert.match(html, /window\.closed/);
  assert.match(html, /All set/);
});
