import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadContactNotes, sanitizeContactNotes, saveContactNotes, setContactNotesPath } from "./contactNotesStore.js";

test("stored contact notes drop junk and empty text", () => {
  assert.deepEqual(
    sanitizeContactNotes({
      "A@B.example": { text: "prefers pricing by camera", updatedAt: 42 },
      "c@d.example": { text: "   ", updatedAt: 1 },
      bad: 4,
    }),
    { "a@b.example": { text: "prefers pricing by camera", updatedAt: 42 } },
  );
});

test("contact notes are written to their own file and read back", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "z8l-contact-notes-"));
  setContactNotesPath(() => path.join(dir, "contact-notes.json"));
  saveContactNotes({ "jordan@brightpath.example": { text: "Gate decision blocked", updatedAt: 7 } });
  assert.deepEqual(loadContactNotes(), {
    "jordan@brightpath.example": { text: "Gate decision blocked", updatedAt: 7 },
  });
  fs.rmSync(dir, { recursive: true, force: true });
});
