import assert from "node:assert/strict";
import test from "node:test";
import { buildRfc822, exclusiveRecipientLanes } from "./gmailOutgoing.js";

const HUB = "abc123@bcc.hubspot.com";

test("HubSpot logging addresses are forced into Bcc and dropped from To and Cc", () => {
  const lanes = exclusiveRecipientLanes(
    ["maya@northline.co", HUB],
    ["jordan@northline.co", HUB],
    ["audit@z8l.app"],
  );
  assert.deepEqual(lanes.to, ["maya@northline.co"]);
  assert.deepEqual(lanes.cc, ["jordan@northline.co"]);
  assert.deepEqual(lanes.bcc, ["audit@z8l.app", HUB]);
});

test("the RFC822 message puts HubSpot only on Bcc", () => {
  const raw = buildRfc822({
    fromName: "Ryan",
    fromEmail: "ryan@spotparking.app",
    to: ["maya@northline.co"],
    cc: [HUB, "jordan@northline.co"],
    bcc: [],
    subject: "Quote",
    body: "Hi",
    attachments: [],
  }).toString("utf8");
  assert.match(raw, /^To: maya@northline\.co$/m);
  assert.match(raw, /^Cc: jordan@northline\.co$/m);
  assert.doesNotMatch(raw, /^Cc:.*bcc\.hubspot\.com/m);
  assert.match(raw, /^Bcc: abc123@bcc\.hubspot\.com$/m);
});
