import assert from "node:assert/strict";
import test from "node:test";
import {
  CONV_ROW_HEIGHT,
  LIST_OVERSCAN_ROWS,
  indexById,
  renderedIndexes,
  revealScrollTop,
  rowWindow,
  rowsHeight,
} from "./listLayout.ts";

const H = CONV_ROW_HEIGHT;

test("row height comes from one constant", () => {
  assert.ok(H > 20 && H < 120);
  assert.equal(rowsHeight(5000, H), 5000 * H);
});

test("about 30 rows render whatever the inbox size", () => {
  for (const count of [100, 1000, 5000, 50_000]) {
    for (const scrollTop of [0, 1234, (count * H) / 2]) {
      const win = rowWindow({ scrollTop, viewportHeight: 800, offset: 0, rowHeight: H, count });
      const rendered = renderedIndexes(win, [], count);
      assert.ok(rendered.length <= 40, `${count} threads at ${scrollTop}: ${rendered.length} rows`);
      assert.ok(rendered.length >= Math.min(count, 12));
    }
  }
});

test("the window covers the viewport and is clamped to the list", () => {
  const win = rowWindow({ scrollTop: 10 * H, viewportHeight: 5 * H, offset: 0, rowHeight: H, count: 100 });
  assert.equal(win.start, 10 - LIST_OVERSCAN_ROWS);
  assert.equal(win.end, 15 + LIST_OVERSCAN_ROWS);
  const top = rowWindow({ scrollTop: 0, viewportHeight: 5 * H, offset: 0, rowHeight: H, count: 100 });
  assert.equal(top.start, 0);
  const bottom = rowWindow({ scrollTop: 99 * H, viewportHeight: 5 * H, offset: 0, rowHeight: H, count: 100 });
  assert.equal(bottom.end, 100);
  assert.deepEqual(rowWindow({ scrollTop: 0, viewportHeight: 500, offset: 0, rowHeight: H, count: 0 }), { start: 0, end: 0 });
});

test("pinned rows above the list push the window down", () => {
  const withoutPins = rowWindow({ scrollTop: 400, viewportHeight: 400, offset: 0, rowHeight: H, count: 500, overscan: 0 });
  const withPins = rowWindow({ scrollTop: 400, viewportHeight: 400, offset: 200, rowHeight: H, count: 500, overscan: 0 });
  assert.ok(withPins.start < withoutPins.start);
});

test("open, focused and menu rows stay mounted when they are outside the window", () => {
  const win = { start: 100, end: 130 };
  const rendered = renderedIndexes(win, [5, 140, null, undefined, 110, 9999, -1], 500);
  assert.deepEqual(rendered.slice(0, 2), [5, 100]);
  assert.ok(rendered.includes(140));
  assert.ok(!rendered.includes(9999));
  assert.ok(!rendered.includes(-1));
  assert.equal(new Set(rendered).size, rendered.length);
  assert.deepEqual([...rendered].sort((a, b) => a - b), rendered, "ascending, so DOM order matches list order");
  assert.equal(rendered.length, 30 + 2);
});

test("revealScrollTop moves the least that shows the row", () => {
  const base = { rowHeight: H, offset: 0, viewportHeight: 10 * H };
  assert.equal(revealScrollTop({ ...base, index: 3, scrollTop: 0 }), null);
  assert.equal(revealScrollTop({ ...base, index: 10, scrollTop: 0 }), 11 * H - 10 * H);
  assert.equal(revealScrollTop({ ...base, index: 2, scrollTop: 5 * H }), 2 * H);
  assert.equal(revealScrollTop({ ...base, index: 0, scrollTop: 0 }), null);
});

test("j/k down the whole list keeps the open row visible and the DOM small", () => {
  const count = 5000;
  const viewportHeight = 800;
  let scrollTop = 0;
  let selected = 0;
  let worstRendered = 0;
  for (let step = 0; step < 400; step++) {
    selected = Math.min(count - 1, selected + 1);
    const target = revealScrollTop({ index: selected, rowHeight: H, offset: 0, scrollTop, viewportHeight });
    if (target !== null) scrollTop = target;
    const win = rowWindow({ scrollTop, viewportHeight, offset: 0, rowHeight: H, count });
    const rendered = renderedIndexes(win, [selected], count);
    assert.ok(rendered.includes(selected), `step ${step}`);
    const rowTop = selected * H;
    assert.ok(rowTop >= scrollTop && rowTop + H <= scrollTop + viewportHeight, "row fully in view");
    worstRendered = Math.max(worstRendered, rendered.length);
  }
  assert.ok(worstRendered <= 40, String(worstRendered));
  for (let step = 0; step < 400; step++) {
    selected = Math.max(0, selected - 1);
    const target = revealScrollTop({ index: selected, rowHeight: H, offset: 0, scrollTop, viewportHeight });
    if (target !== null) scrollTop = target;
    assert.ok(selected * H >= scrollTop);
  }
  assert.equal(selected, 0);
});

test("a range select from a row far from the window still has both ends mounted", () => {
  const win = rowWindow({ scrollTop: 0, viewportHeight: 800, offset: 0, rowHeight: H, count: 5000 });
  const rendered = renderedIndexes(win, [2400, 2401], 5000);
  assert.ok(rendered.includes(2400) && rendered.includes(2401));
  assert.ok(rendered.length <= win.end - win.start + 2);
});

test("indexById maps ids to positions", () => {
  const map = indexById(["a", "b", "c"]);
  assert.equal(map.get("b"), 1);
  assert.equal(map.get("z"), undefined);
});

test("a window left over from a longer list never renders rows that no longer exist", () => {
  const rendered = renderedIndexes({ start: 20, end: 50 }, [3], 25);
  assert.deepEqual(rendered, [3, 20, 21, 22, 23, 24]);
  assert.deepEqual(renderedIndexes({ start: 20, end: 50 }, [], 10), []);
});
