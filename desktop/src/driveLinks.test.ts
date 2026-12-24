import assert from "node:assert/strict";
import test from "node:test";
import { extractDriveLinks } from "./driveLinks.ts";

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
