import assert from "node:assert/strict";
import test from "node:test";
import { driveLinksForPreview, extractDriveLinks } from "./driveLinks.ts";

const FOLDER = "1m7RAO4Yh2crRfPilMe1DuO8-N-cEEVev";

test("a Drive folder link, with or without scheme or account segment", () => {
  assert.deepEqual(
    extractDriveLinks(`Here you go: https://drive.google.com/drive/folders/${FOLDER}?usp=sharing`),
    [{ id: FOLDER, kind: "folder", url: `https://drive.google.com/drive/folders/${FOLDER}` }],
  );
  assert.equal(extractDriveLinks(`drive.google.com/drive/folders/${FOLDER}`)[0]?.kind, "folder");
  assert.equal(
    extractDriveLinks(`https://drive.google.com/drive/u/0/folders/${FOLDER}`)[0]?.id,
    FOLDER,
  );
});

test("Drive file and Docs links", () => {
  const links = extractDriveLinks(
    [
      "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view?usp=sharing",
      "https://docs.google.com/document/d/1DocIdDocIdDocIdDocId/edit#heading=h.1",
      "https://docs.google.com/spreadsheets/u/0/d/1SheetIdSheetIdSheetId/edit",
      "https://drive.google.com/open?id=1OpenIdOpenIdOpenIdOpen",
    ].join("\n"),
  );
  assert.deepEqual(
    links.map((link) => [link.id, link.kind]),
    [
      ["1AbCdEfGhIjKlMnOpQrStUv", "file"],
      ["1DocIdDocIdDocIdDocId", "file"],
      ["1SheetIdSheetIdSheetId", "file"],
    ],
  );
  assert.equal(links[1]?.url, "https://docs.google.com/document/d/1DocIdDocIdDocIdDocId/edit");
  assert.equal(
    extractDriveLinks("https://drive.google.com/open?id=1OpenIdOpenIdOpenIdOpen")[0]?.id,
    "1OpenIdOpenIdOpenIdOpen",
  );
});

test("hrefs in HTML, entities decoded, duplicates and trailing punctuation dropped", () => {
  const html = `<a href="https://drive.google.com/drive/folders/${FOLDER}?usp=sharing&amp;sa=D">Files</a>`;
  const links = extractDriveLinks(html, `again (https://drive.google.com/drive/folders/${FOLDER}).`);
  assert.equal(links.length, 1);
  assert.equal(links[0]?.id, FOLDER);
});

test("non-Drive and malformed links are ignored", () => {
  assert.deepEqual(
    extractDriveLinks(
      "https://drive.google.com/drive/my-drive https://docs.google.com/forms/ https://example.com/file/d/1AbCdEfGhIjKlMnOpQrStUv https://drive.google.com/file/d/short/view",
    ),
    [],
  );
  assert.deepEqual(extractDriveLinks("", null, undefined), []);
});

const GUIDE = "1oczjsVfgjNphgNkgF9e2OWfE5bnjQVYi";
const INTRO = "1rIkeSsh4kUdjkg782KPllQgKU9ZqMSfd";

test("preview cards use HTML links when the plain body has none", () => {
  const html = `<p>You can also open them in Drive:</p><ul><li><a href="https://drive.google.com/file/d/${GUIDE}/view">Guide</a></li><li><a href="https://drive.google.com/file/d/${INTRO}/view">Video</a></li></ul>`;
  assert.deepEqual(
    driveLinksForPreview("You can also open them in Drive:", html).map((link) => link.id),
    [GUIDE, INTRO],
  );
});

test("preview cards ignore Drive links that live only in quoted history", () => {
  const html = `<div dir="ltr">Looks amazing! Looking forward to helping out with this</div><br><div class="gmail_quote gmail_quote_container"><div class="gmail_attr">On Tue, Dec 29, 2026 at 12:29 PM Vicky Herron wrote:</div><blockquote class="gmail_quote"><p>You can also open them in Drive:</p><a href="https://drive.google.com/file/d/${GUIDE}/view">Guide</a><a href="https://drive.google.com/file/d/${INTRO}/view">Video</a></blockquote></div>`;
  assert.deepEqual(driveLinksForPreview("Looks amazing! Looking forward to helping out with this", html), []);
});

test("a reply that adds its own Drive link still gets a card", () => {
  const html = `<div>Here is the deck: <a href="https://drive.google.com/file/d/${GUIDE}/view">Guide</a></div><div class="gmail_quote"><a href="https://drive.google.com/file/d/${INTRO}/view">Video</a></div>`;
  assert.deepEqual(
    driveLinksForPreview("Here is the deck", html).map((link) => link.id),
    [GUIDE],
  );
});
