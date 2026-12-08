import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadContactOverrides, sanitizeContactOverrides, saveContactOverrides, setContactOverridesPath } from "./contactOverridesStore.js";

test("stored contact edits drop junk", () => {
  assert.deepEqual(
    sanitizeContactOverrides({ "A@B.example": { name: " A ", websites: ["x", 3], other: 1 }, bad: 4 }),
    { "a@b.example": { name: "A", websites: ["x"] } },
  );
});

test("contact edits are written to their own file and read back", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-contact-overrides-"));
  setContactOverridesPath(() => path.join(dir, "contact-overrides.json"));
  saveContactOverrides({ "jordan@brightpath.example": { name: "Jordan Park", phones: ["1", "2"] } });
  assert.deepEqual(loadContactOverrides(), { "jordan@brightpath.example": { name: "Jordan Park", phones: ["1", "2"] } });
  fs.rmSync(dir, { recursive: true, force: true });
});
