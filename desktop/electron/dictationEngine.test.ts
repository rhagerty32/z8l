import assert from "node:assert/strict";
import test from "node:test";
import {
  dictationEngineLabel,
  parakeetDownloadLabel,
  selectDictationEngine,
  shouldStartParakeetDownload,
} from "./dictationEngine.js";

test("Parakeet runs only after the model is ready", () => {
  assert.deepEqual(selectDictationEngine({ modelState: "ready" }), {
    engine: "parakeet",
    fallback: false,
    reason: "Parakeet ready",
  });
  assert.equal(dictationEngineLabel("parakeet"), "Parakeet TDT v3 (on-device)");
});

test("Apple Speech is the fallback when the model is missing, downloading, or failed", () => {
  assert.equal(selectDictationEngine({ modelState: "idle" }).engine, "apple");
  assert.equal(selectDictationEngine({ modelState: "idle" }).reason, "not downloaded");
  assert.equal(selectDictationEngine({ modelState: "downloading" }).reason, "model downloading");
  assert.equal(selectDictationEngine({ modelState: "verifying" }).engine, "apple");
  assert.equal(selectDictationEngine({ modelState: "error" }).reason, "offline or error");
  assert.equal(selectDictationEngine({ modelState: "ready", parakeetStartFailed: true }).reason, "helper startup failure");
  assert.equal(selectDictationEngine({ modelState: "ready", helperHasParakeet: false }).engine, "apple");
  assert.equal(dictationEngineLabel("apple"), "Apple Speech");
});

test("background download starts only when online and not recently failed", () => {
  assert.equal(shouldStartParakeetDownload({ modelState: "idle", online: true, failedRecently: false }), true);
  assert.equal(shouldStartParakeetDownload({ modelState: "error", online: true, failedRecently: false }), true);
  assert.equal(shouldStartParakeetDownload({ modelState: "idle", online: false, failedRecently: false }), false);
  assert.equal(shouldStartParakeetDownload({ modelState: "idle", online: true, failedRecently: true }), false);
  assert.equal(shouldStartParakeetDownload({ modelState: "ready", online: true, failedRecently: false }), false);
  assert.equal(shouldStartParakeetDownload({ modelState: "downloading", online: true, failedRecently: false }), false);
});

test("download label includes a rounded percent", () => {
  assert.equal(parakeetDownloadLabel(42.4), "Downloading enhanced dictation… 42%");
  assert.equal(parakeetDownloadLabel(null), "Downloading enhanced dictation…");
});

test("Apple preference wins even when Parakeet is ready", () => {
  assert.deepEqual(selectDictationEngine({ preference: "apple", modelState: "ready" }), {
    engine: "apple",
    fallback: false,
    reason: "Apple Speech selected",
  });
});
