import assert from "node:assert/strict";
import test from "node:test";

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  },
  document: {
    documentElement: {
      style: { setProperty() {}, removeProperty() {} },
      dataset: {},
      getAttribute: () => null,
      setAttribute() {},
      removeAttribute() {},
    },
  },
});

const { beginSearchResultsLayout, endSearchResultsLayout, getAppPrefs, patchAppPrefs } = await import("./appPrefs.ts");

test("a search list uses single pane, then the saved layout returns", () => {
  patchAppPrefs({ layoutMode: "vertical" });
  beginSearchResultsLayout();
  assert.equal(getAppPrefs().layoutMode, "single");
  assert.equal(store.get("z8l.layoutMode"), "vertical");
  endSearchResultsLayout();
  assert.equal(getAppPrefs().layoutMode, "vertical");
  assert.equal(store.get("z8l.layoutMode"), "vertical");
});

test("single pane stays single pane", () => {
  patchAppPrefs({ layoutMode: "single" });
  beginSearchResultsLayout();
  endSearchResultsLayout();
  assert.equal(getAppPrefs().layoutMode, "single");
});

test("a layout choice during the search list is kept", () => {
  patchAppPrefs({ layoutMode: "vertical" });
  beginSearchResultsLayout();
  patchAppPrefs({ layoutMode: "horizontal" });
  endSearchResultsLayout();
  assert.equal(getAppPrefs().layoutMode, "horizontal");
});
