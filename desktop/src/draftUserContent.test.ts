import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  },
});

const { addSignature, emptyLibrary, makeBlock, newSignature } = await import("./signatureLibrary.ts");
const { LIBRARY_KEY, reloadLibrary } = await import("./signatureStore.ts");
const { draftHasText } = await import("./replyDrafts.ts");

const reply = newSignature("Reply", [makeBlock("text", { value: "Sent from z8l on iPhone" })]);
let lib = addSignature(emptyLibrary(), reply, "ryan@spotparking.com");
lib = {
  ...lib,
  fallback: { newMessages: reply.id, replies: reply.id },
};
store.set(LIBRARY_KEY, JSON.stringify(lib));
reloadLibrary();

const SIGNED_REPLY_HTML = `<div><br></div>
<div class="gmail_signature" id="z8l-signature" data-smartmail="gmail_signature">
<div>Sent from z8l on iPhone</div>
</div>`;

test("draftHasText ignores a signature-only reply body", () => {
  assert.equal(draftHasText(""), false);
  assert.equal(draftHasText("<br>"), false);
  assert.equal(draftHasText("<p>&nbsp;</p><div> </div>"), false);
  assert.equal(draftHasText(SIGNED_REPLY_HTML), false);
  assert.equal(draftHasText("—\nSent from z8l on iPhone"), false);
  assert.equal(draftHasText("<p>hi</p>"), true);
  assert.equal(draftHasText(`<p>hi</p>${SIGNED_REPLY_HTML}`), true);
});
