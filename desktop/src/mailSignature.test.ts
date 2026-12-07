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
  },
});

const { appendedTo, applyingPerson, classicBlocks, defaultSignature, isPlaceholder, shouldInclude, WRAPPER_ID } =
  await import("./mailSignature.ts");
const { loadSignature } = await import("./signatureStore.ts");

const person = { name: "Ryan Hagerty", email: "ryan@example.com", title: "Founder", company: "z8l" };
const realSignature = () => ({
  ...defaultSignature(),
  enabled: true,
  blocks: classicBlocks(person as never),
});
const placeholderOn = () => ({ ...defaultSignature(), enabled: true });
const KEY = "z8l-signature";

test("default signature is off and never included", () => {
  const sig = defaultSignature();
  assert.equal(sig.enabled, false);
  assert.equal(sig.onNewMessages, true);
  assert.equal(sig.onReplies, true);
  assert.equal(shouldInclude(sig, false), false);
  assert.equal(shouldInclude(sig, true), false);
});

test("default signature leaves the body unchanged", () => {
  assert.equal(appendedTo(defaultSignature(), "<p>hi</p>", false), "<p>hi</p>");
  assert.equal(appendedTo(defaultSignature(), "<p>hi</p>", true), "<p>hi</p>");
});

test("enabled real signature is included on new messages and replies", () => {
  const sig = realSignature();
  assert.equal(isPlaceholder(sig), false);
  assert.equal(shouldInclude(sig, false), true);
  assert.equal(shouldInclude(sig, true), true);
  const out = appendedTo(sig, "<p>hi</p>", false);
  assert.ok(out.includes(WRAPPER_ID));
  assert.ok(out.includes("Ryan Hagerty"));
});

test("signature goes above the quote in replies", () => {
  const body = '<p>hi</p><div class="gmail_quote">On Mon, someone wrote:<blockquote>old</blockquote></div>';
  const out = appendedTo(realSignature(), body, true);
  assert.ok(out.indexOf(WRAPPER_ID) > -1);
  assert.ok(out.indexOf(WRAPPER_ID) < out.indexOf("gmail_quote"));
});

test("onReplies false skips replies only", () => {
  const sig = { ...realSignature(), onReplies: false };
  assert.equal(shouldInclude(sig, true), false);
  assert.equal(appendedTo(sig, "<p>hi</p>", true), "<p>hi</p>");
  assert.equal(shouldInclude(sig, false), true);
});

test("placeholder template is never sent even when switched on", () => {
  const sig = placeholderOn();
  assert.equal(isPlaceholder(sig), true);
  assert.equal(shouldInclude(sig, false), false);
  assert.equal(shouldInclude(sig, true), false);
  assert.equal(appendedTo(sig, "<p>hi</p>", false), "<p>hi</p>");
});

test("placeholder: name alone or email alone counts", () => {
  const nameOnly = { ...defaultSignature(), enabled: true, blocks: classicBlocks({ email: "a@b.co" } as never) };
  assert.equal(isPlaceholder(nameOnly), true);
  const emailOnly = { ...defaultSignature(), enabled: true, blocks: classicBlocks({ name: "Ana" } as never) };
  assert.equal(isPlaceholder(emailOnly), true);
});

test("placeholder email in a disabled contact field does not count", () => {
  const sig = realSignature();
  const blocks = sig.blocks.map((block) =>
    block.kind === "contact"
      ? {
          ...block,
          contactFields: [
            ...block.contactFields,
            { id: "x", kind: "email" as const, value: "you@company.com", enabled: false },
          ],
        }
      : block,
  );
  assert.equal(isPlaceholder({ ...sig, blocks }), false);
});

test("Fill from account clears the placeholder", () => {
  const filled = applyingPerson(placeholderOn(), person as never);
  assert.equal(isPlaceholder(filled), false);
  assert.equal(shouldInclude(filled, false), true);
});

test("HTML-mode signature ignores leftover template blocks", () => {
  const sig = { ...placeholderOn(), mode: "html" as const, htmlSource: "<p>Ryan</p>" };
  assert.equal(isPlaceholder(sig), false);
  assert.equal(shouldInclude(sig, false), true);
});

test("load: no saved key gives the default (off)", () => {
  store.clear();
  const sig = loadSignature();
  assert.equal(sig.enabled, false);
  assert.equal(store.has(KEY), false);
});

test("load: saved real signature that is on stays on", () => {
  store.clear();
  store.set(KEY, JSON.stringify(realSignature()));
  const before = store.get(KEY);
  const sig = loadSignature();
  assert.equal(sig.enabled, true);
  assert.equal(store.get(KEY), before);
});

test("load: saved real signature that is off stays off", () => {
  store.clear();
  store.set(KEY, JSON.stringify({ ...realSignature(), enabled: false }));
  assert.equal(loadSignature().enabled, false);
});

test("load: saved placeholder that is on is switched off and written back once", () => {
  store.clear();
  store.set(KEY, JSON.stringify(placeholderOn()));
  const sig = loadSignature();
  assert.equal(sig.enabled, false);
  assert.equal(JSON.parse(store.get(KEY)!).enabled, false);
  const again = loadSignature();
  assert.equal(again.enabled, false);
});

test("load: legacy saved key without enabled field falls back to off", () => {
  store.clear();
  const { enabled: _drop, ...rest } = realSignature();
  store.set(KEY, JSON.stringify(rest));
  assert.equal(loadSignature().enabled, false);
});

test("load: corrupt JSON falls back to the default", () => {
  store.clear();
  store.set(KEY, "{not json");
  assert.equal(loadSignature().enabled, false);
});
