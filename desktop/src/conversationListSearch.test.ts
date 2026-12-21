import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const list = readFileSync(join(here, "components/ConversationList.tsx"), "utf8");
const css = readFileSync(join(here, "index.css"), "utf8");

test("search result rows show a Trash chip on trashed hits", () => {
  assert.match(list, /searching && conversation\.mailbox === "trash"/);
  assert.match(list, /className="conv-mailbox-chip"/);
  assert.match(list, /title="In Trash"/);
  assert.match(list, /searching: Boolean\(searchQuery\)/);
  assert.match(css, /\.conv-mailbox-chip\s*\{/);
});
