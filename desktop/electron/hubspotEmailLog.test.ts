import assert from "node:assert/strict";
import test from "node:test";
import { hubSpotEmailLogProperties } from "./hubspotEmailLog.js";

test("hubSpotEmailLogProperties includes Cc recipients", () => {
  const props = hubSpotEmailLogProperties({
    subject: "Hello",
    text: "Body",
    from: "me@company.com",
    to: ["one@x.com", "two@x.com"],
    cc: ["cc@x.com"],
  });
  assert.equal(props.hs_email_to_email, "one@x.com;two@x.com");
  assert.equal(props.hs_email_cc_email, "cc@x.com");
});

test("hubSpotEmailLogProperties includes Bcc recipients", () => {
  const props = hubSpotEmailLogProperties({
    subject: "Hello",
    text: "Body",
    from: "me@company.com",
    to: ["one@x.com"],
    bcc: ["audit@x.com"],
  });
  assert.equal(props.hs_email_bcc_email, "audit@x.com");
});

test("hubSpotEmailLogProperties omits Cc when empty", () => {
  const props = hubSpotEmailLogProperties({
    subject: "Hello",
    text: "Body",
    from: "me@company.com",
    to: ["one@x.com"],
  });
  assert.equal(props.hs_email_to_email, "one@x.com");
  assert.equal(props.hs_email_cc_email, undefined);
});