import assert from "node:assert/strict";
import test from "node:test";
import { getContactNote, normalizeContactNotes, setContactNote } from "./contactNotes.ts";

test("notes normalize keys and drop empty text", () => {
  assert.deepEqual(
    normalizeContactNotes({
      "A@B.example": { text: "note", updatedAt: 3 },
      "c@d.example": { text: " ", updatedAt: 3 },
      junk: "nope",
    }),
    { "a@b.example": { text: "note", updatedAt: 3 } },
  );
});

test("setContactNote saves, updates, and clears", () => {
  setContactNote("Person@Example.com", "first", 100);
  assert.deepEqual(getContactNote("person@example.com"), { text: "first", updatedAt: 100 });
  setContactNote("person@example.com", "second", 200);
  assert.deepEqual(getContactNote("person@example.com"), { text: "second", updatedAt: 200 });
  setContactNote("person@example.com", "", 300);
  assert.equal(getContactNote("person@example.com"), undefined);
});
