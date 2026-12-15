import assert from "node:assert/strict";
import test from "node:test";
import { finishSheet, setCell, type SheetRows } from "./model.ts";
import { columnLabel, sheetToGridHtml } from "./gridHtml.ts";

function sheet(cells: string[][]) {
  const rows: SheetRows = new Map();
  let maxCol = 0;
  cells.forEach((row, r) => {
    row.forEach((t, c) => {
      setCell(rows, r, c, { t, n: /^\d/.test(t) ? 1 : undefined });
      if (c > maxCol) maxCol = c;
    });
  });
  return finishSheet("Quote", rows, cells.length - 1, maxCol, true);
}

test("a spreadsheet becomes the same z8l-grid markup as an inline message table", () => {
  const { html, truncated } = sheetToGridHtml(
    sheet([
      ["Item", "Price"],
      ["Gate arm", "1450"],
    ]),
  );
  assert.equal(truncated, false);
  assert.match(html, /<table class="z8l-grid">/);
  assert.match(html, /<th class="z8l-grid-col">A<\/th><th class="z8l-grid-col">B<\/th>/);
  assert.match(html, /<th class="z8l-grid-row">1<\/th><td>Item<\/td><td>Price<\/td>/);
  assert.match(html, /<th class="z8l-grid-row">2<\/th><td>Gate arm<\/td><td class="is-num">1450<\/td>/);
});

test("column letters continue past Z", () => {
  assert.equal(columnLabel(0), "A");
  assert.equal(columnLabel(25), "Z");
  assert.equal(columnLabel(26), "AA");
});

test("cell text is escaped and oversized sheets are capped", () => {
  const wide = sheet([["<x>", "a".repeat(3)], ["b", "c"]]);
  const { html } = sheetToGridHtml(wide);
  assert.match(html, /&lt;x&gt;/);
  const tallRows = Array.from({ length: 8 }, (_, i) => [`r${i}`, "1"]);
  const { truncated, rowCount } = sheetToGridHtml(sheet(tallRows), { maxRows: 3, maxCols: 2 });
  assert.equal(truncated, true);
  assert.equal(rowCount, 3);
});
