import assert from "node:assert/strict";
import test from "node:test";
import {
  commonTokenPrefix,
  dictationEscapeShouldStop,
  dictationTokens,
  splitDictationTranscript,
  stableExtension,
  stripDictationHtml,
} from "./dictationInline.ts";

test("splitDictationTranscript separates locked prefix from live tail", () => {
  assert.deepEqual(splitDictationTranscript("", "hello there"), {
    stable: "",
    volatile: "hello there",
  });
  assert.deepEqual(splitDictationTranscript("hello there.", "hello there. and more"), {
    stable: "hello there.",
    volatile: " and more",
  });
  // Non-prefix stable text never locks wrong words into the composer.
  assert.deepEqual(splitDictationTranscript("hello there.", "hello their"), {
    stable: "",
    volatile: "hello their",
  });
});

test("stableExtension is append-only", () => {
  assert.equal(stableExtension("", "Hello."), "Hello.");
  assert.equal(stableExtension("Hello.", "Hello. Again."), " Again.");
  assert.equal(stableExtension("Hello.", "Hello."), null);
  // Revisions/shrinkage of locked text are ignored, never rewritten.
  assert.equal(stableExtension("Hello.", "Hallo."), null);
  assert.equal(stableExtension("Hello.", "Hell"), null);
});

test("volatile token diff keeps unchanged words in place", () => {
  const previous = dictationTokens("does it show up");
  const next = dictationTokens("does it show up as I talk");
  assert.equal(commonTokenPrefix(previous, next), previous.length);
  const revised = dictationTokens("does it show up as I'm talking");
  assert.equal(commonTokenPrefix(next, revised), 10);
  assert.deepEqual(dictationTokens("a  b"), ["a", "  ", "b"]);
});

test("stripDictationHtml keeps text, drops decoration spans", () => {
  const html =
    'Hi <span data-dictation="root" class="composer-dictation-inline"> ' +
    '<span data-dictation="stable"><span data-dictation="word" class="composer-dictation-inline-word is-settling">hello</span></span>' +
    '<span data-dictation="volatile" class="composer-dictation-inline-tail"> there</span></span>!';
  assert.equal(stripDictationHtml(html), "Hi  hello there!");
  assert.equal(stripDictationHtml("<b>keep</b> spans"), "<b>keep</b> spans");
});

test("Escape stops dictation unless a menu owns it", () => {
  const esc = { key: "Escape", metaKey: false, ctrlKey: false, altKey: false, isComposing: false };
  assert.equal(dictationEscapeShouldStop(esc, true, false), true);
  assert.equal(dictationEscapeShouldStop(esc, true, true), false);
  assert.equal(dictationEscapeShouldStop(esc, false, false), false);
  assert.equal(dictationEscapeShouldStop({ ...esc, metaKey: true }, true, false), false);
  assert.equal(dictationEscapeShouldStop({ ...esc, key: "Enter" }, true, false), false);
});
