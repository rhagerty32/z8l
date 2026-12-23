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

const { emptyLibrary } = await import("./signatureLibrary.ts");
const { LIBRARY_KEY, reloadLibrary } = await import("./signatureStore.ts");
const { configuredSignatureTexts } = await import("./draftSignatures.ts");
const { draftHasUserBody, replyBodyShouldSync } = await import("./draftUserContent.ts");

store.set(LIBRARY_KEY, JSON.stringify(emptyLibrary()));
reloadLibrary();

const IPHONE_ONE_LINE = "— Sent from z8l on iPhone";
const IPHONE_TWO_LINE = "—\nSent from z8l on iPhone";
const IPHONE_BARE = "Sent from z8l on iPhone";

test("configuredSignatureTexts includes the built-in iPhone signature when the Mac library is empty", () => {
  const texts = configuredSignatureTexts().map((item) => item.replace(/\s+/g, " ").trim());
  assert.equal(
    texts.some((item) => item.includes("Sent from z8l on iPhone")),
    true,
  );
});

test("an empty Mac signature library still treats an iPhone signature-only draft as blank", () => {
  assert.equal(draftHasUserBody(IPHONE_ONE_LINE), false);
  assert.equal(draftHasUserBody(IPHONE_TWO_LINE), false);
  assert.equal(draftHasUserBody(IPHONE_BARE), false);
  assert.equal(draftHasUserBody(`<div>${IPHONE_ONE_LINE}</div>`), false);
  assert.equal(replyBodyShouldSync(IPHONE_ONE_LINE, 0), false);
});

test("typed reply text still counts when the only signature is the built-in iPhone line", () => {
  assert.equal(draftHasUserBody(`<p>On it</p><div>${IPHONE_ONE_LINE}</div>`), true);
});
