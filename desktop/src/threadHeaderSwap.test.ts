import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));

test("the subthread header keeps both title lines for the lift", () => {
  const thread = readFileSync(join(root, "components/Thread.tsx"), "utf8");
  const css = readFileSync(join(root, "index.css"), "utf8");
  assert.match(thread, /thread-kicker-swap/);
  assert.match(thread, /thread-with-swap/);
  assert.match(css, /\.thread-pane\.is-forward-open \.thread-kicker-swap/);
  assert.match(css, /\.thread-pane\.is-forward-open \.thread-with-swap/);
  assert.match(css, /grid-template-rows 480ms cubic-bezier\(0\.22, 0\.9, 0\.28, 1\)/);
});
