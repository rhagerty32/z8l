import assert from "node:assert/strict";
import test from "node:test";
import { partitionRecipientLanes, threadReplyBook, visibleHubSpotLogRecipients } from "./sendRecipients.ts";

const HUB = "abc123@bcc.hubspot.com";

test("reply-all keeps the sender in To and everyone else in Cc", () => {
  const book = threadReplyBook({
    customized: false,
    room: ["maya@northline.co", "jordan@northline.co", "ops@northline.co"],
    primary: "maya@northline.co",
  });
  assert.deepEqual(book, {
    to: ["maya@northline.co"],
    cc: ["jordan@northline.co", "ops@northline.co"],
    bcc: [],
  });
});

test("a customized book is what send uses, not a rebuilt reply-all", () => {
  const book = threadReplyBook({
    customized: true,
    stored: { to: ["ops@northline.co"], cc: ["maya@northline.co"], bcc: ["audit@z8l.app"] },
    room: ["maya@northline.co", "jordan@northline.co", "ops@northline.co"],
    primary: "maya@northline.co",
  });
  assert.deepEqual(book, {
    to: ["ops@northline.co"],
    cc: ["maya@northline.co"],
    bcc: ["audit@z8l.app"],
  });
});

test("the HubSpot logging address is only in Bcc, even if it arrived in To or Cc", () => {
  const lanes = partitionRecipientLanes(
    {
      to: ["maya@northline.co", HUB],
      cc: ["jordan@northline.co", HUB],
      bcc: ["audit@z8l.app"],
    },
    HUB,
  );
  assert.deepEqual(lanes.to, ["maya@northline.co"]);
  assert.deepEqual(lanes.cc, ["jordan@northline.co"]);
  assert.deepEqual(lanes.bcc, ["audit@z8l.app", HUB]);
});

test("tracking off still moves a HubSpot BCC address out of Cc", () => {
  const lanes = partitionRecipientLanes(
    {
      to: ["maya@northline.co"],
      cc: [HUB, "jordan@northline.co"],
      bcc: [],
    },
    null,
  );
  assert.deepEqual(lanes.to, ["maya@northline.co"]);
  assert.deepEqual(lanes.cc, ["jordan@northline.co"]);
  assert.deepEqual(lanes.bcc, [HUB]);
});

test("an address that sits in To is not also Cc or Bcc", () => {
  const lanes = partitionRecipientLanes(
    {
      to: ["maya@northline.co"],
      cc: ["maya@northline.co", "jordan@northline.co"],
      bcc: ["maya@northline.co", "hidden@z8l.app"],
    },
    null,
  );
  assert.deepEqual(lanes, {
    to: ["maya@northline.co"],
    cc: ["jordan@northline.co"],
    bcc: ["hidden@z8l.app"],
  });
});

test("HubSpot CRM logging omits the BCC sink address", () => {
  const logged = visibleHubSpotLogRecipients({
    to: ["maya@northline.co"],
    cc: ["jordan@northline.co"],
    bcc: ["audit@z8l.app", HUB],
  });
  assert.deepEqual(logged, {
    to: ["maya@northline.co"],
    cc: ["jordan@northline.co"],
    bcc: ["audit@z8l.app"],
  });
});
