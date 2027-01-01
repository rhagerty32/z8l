import assert from "node:assert/strict";
import test from "node:test";
import { extractJsonObject } from "./jsonParse.js";

test("JSON can be pulled out of fences or surrounding text", () => {
  assert.deepEqual(extractJsonObject('{"kind":"thanks","body":"ok"}'), { kind: "thanks", body: "ok" });
  assert.deepEqual(extractJsonObject('```json\n{"summary":"Hi"}\n```'), { summary: "Hi" });
  assert.deepEqual(extractJsonObject('Here you go\n{"body":"Hello"}\nThanks'), { body: "Hello" });
  assert.equal(extractJsonObject("no json here"), null);
});
