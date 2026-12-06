import assert from "node:assert/strict";
import test from "node:test";
import { parseProfile } from "./personProfile.js";

test("parseProfile reads a phone that shares a signature line", () => {
  const profile = parseProfile(
    "Ryan Hagerty BeetSaber phone: (509) 655-5401 email: ry2402@gmail.com",
    "Ryan Hagerty",
    "ry2402@gmail.com",
  );
  assert.equal(profile.phone, "(509) 655-5401");
});

test("parseProfile ignores a phone that was cut off", () => {
  const profile = parseProfile(
    "Ryan Hagerty BeetSaber phone: (509) 655-",
    "Ryan Hagerty",
    "ry2402@gmail.com",
  );
  assert.equal(profile.phone, "");
});
