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

test("parseProfile uses a website written in the signature and skips a social link", () => {
  const profile = parseProfile(
    "Steven Philbin\nAttorney\nhttps://www.linkedin.com/in/steven\nwww.leehayes.com",
    "Steven Philbin",
    "steven.philbin@leehayes.com",
  );
  assert.equal(profile.website, "https://www.leehayes.com");
});

test("parseProfile reads a website that shares a line with other text", () => {
  const profile = parseProfile(
    "Lee Hayes | https://leehayes.com/people | (509) 555-0100",
    "Steven Philbin",
    "steven.philbin@leehayes.com",
  );
  assert.equal(profile.website, "https://leehayes.com/people");
  assert.equal(profile.phone, "(509) 555-0100");
});

test("parseProfile ignores a phone that was cut off", () => {
  const profile = parseProfile(
    "Ryan Hagerty BeetSaber phone: (509) 655-",
    "Ryan Hagerty",
    "ry2402@gmail.com",
  );
  assert.equal(profile.phone, "");
});
