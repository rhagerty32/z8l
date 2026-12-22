import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { pushHealthAction } from "./pushHealthUi.ts";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("the warning stays hidden while push is healthy", () => {
  assert.equal(pushHealthAction({ state: "connected", visible: false }), null);
});

test("a visible drop offers one reconnect that also checks mail", () => {
  const action = pushHealthAction({ state: "stalled", visible: true });
  assert.ok(action);
  assert.match(action.label, /reconnect/i);
  assert.equal(action.reconnect, true);
  assert.equal(action.checkMail, true);
});

test("the shell mounts the silent push indicator and main exposes health", () => {
  const chrome = read("./components/ShellChrome.tsx");
  assert.match(chrome, /PushHealthIndicator/);
  const main = read("../electron/main.ts");
  assert.match(main, /z8l:push-health/);
  assert.match(main, /z8l:push-health-reconnect/);
  const preload = read("../electron/preload.cjs");
  assert.match(preload, /pushHealth/);
  assert.match(preload, /reconnectPushHealth/);
});
