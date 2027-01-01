import assert from "node:assert/strict";
import test from "node:test";
import { parseGoHighLevelTrackedList } from "./gohighlevelTracked.ts";

test("legacy tracked contact arrays still parse", () => {
  const list = parseGoHighLevelTrackedList(
    JSON.stringify([{ id: "c1", name: "Sam Lee", email: "sam@example.com", companyName: "Acme", tags: ["vip"] }]),
  );
  assert.equal(list.items[0]?.id, "c1");
  assert.equal(list.removed.length, 0);
});

test("list storage keeps tombstones", () => {
  const list = parseGoHighLevelTrackedList(
    JSON.stringify({
      items: [{ id: "c2", name: "Priya", email: "priya@northline.co", companyName: "Northline", tags: [] }],
      removed: [{ id: "c1", at: "2027-01-01T22:00:00.000Z" }],
    }),
  );
  assert.equal(list.items[0]?.email, "priya@northline.co");
  assert.equal(list.removed[0]?.id, "c1");
});
