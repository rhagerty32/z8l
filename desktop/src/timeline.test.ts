import assert from "node:assert/strict";
import test from "node:test";
import { namesFromPeople, timelineItems } from "./timeline.ts";
import type { Message } from "./types.ts";

function message(id: string, from: string, recipients: string[], sentAt: string): Message {
  return {
    id,
    conversationID: "thread",
    from,
    sentAt,
    body: id,
    recipientEmails: recipients,
    attachments: [],
  };
}

test("a reply that uses your other address stays in the main thread", () => {
  const messages = [
    message("m0", "ethan@millerse.com", ["ryan@spotparking.app"], "2026-11-04T22:05:59.000Z"),
    message(
      "m1",
      "ryan@spotparking.com",
      ["ethan@millerse.com", "cooper@spotparking.com", "ryan@spotparking.app"],
      "2026-11-04T23:55:50.000Z",
    ),
    message(
      "m4",
      "cooper@spotparking.com",
      ["ethan@millerse.com", "ryan@spotparking.app"],
      "2026-12-17T23:28:39.000Z",
    ),
  ];
  const names = namesFromPeople({}, new Set(["ryan@spotparking.com"]));
  const items = timelineItems(messages, names);
  assert.equal(items.some((item) => item.kind === "branchCluster"), false);
  assert.deepEqual(
    items.filter((item) => item.kind === "message").map((item) => (item.kind === "message" ? item.message.id : "")),
    ["m0", "m1", "m4"],
  );
});

test("a reply that leaves you off is still a side branch", () => {
  const messages = [
    message("m0", "ethan@millerse.com", ["ryan@spotparking.com", "cooper@spotparking.com"], "2026-11-04T22:05:59.000Z"),
    message("m1", "cooper@spotparking.com", ["ethan@millerse.com"], "2026-11-04T23:00:00.000Z"),
  ];
  const names = namesFromPeople({}, new Set(["ryan@spotparking.com"]));
  const items = timelineItems(messages, names);
  assert.equal(items.some((item) => item.kind === "branchCluster"), true);
});
