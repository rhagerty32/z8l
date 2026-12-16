import assert from "node:assert/strict";
import test from "node:test";
import { SMART_CARD_GALLERY } from "./gallerySpec.ts";
import { smartCardFromGallery } from "./mapSpecTexts.ts";

test("gallery spec has 58 variants", () => {
  assert.equal(SMART_CARD_GALLERY.length, 58);
});

test("every gallery row maps to a smart card", () => {
  for (const entry of SMART_CARD_GALLERY) {
    const card = smartCardFromGallery(entry);
    assert.equal(card.kind, entry.kind);
    if (entry.state.toLowerCase().includes("low confidence")) {
      assert.equal(card.display, "fallback");
    } else {
      assert.equal(card.display, "card");
    }
  }
});