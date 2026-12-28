import assert from "node:assert/strict";
import test from "node:test";
import { CONV_ROW_HEIGHT } from "./listLayout.ts";
import { gmailBeforeDay, listPrefixKey, loadOlderRequest, OLDER_MISS_CAP, OLDER_NEAR_PX, OLDER_PAGE_ROWS, olderFollowUp } from "./olderMail.ts";
import type { Nav } from "./types.ts";

test("inbox-backed views page Gmail, and an open Gmail search pages too", () => {
  const inbox: Nav = { kind: "mailbox", mailbox: "inbox" };
  assert.deepEqual(loadOlderRequest(inbox, "", null), { kind: "mailbox", mailbox: "inbox" });
  assert.equal(loadOlderRequest(inbox, "invoice", null), null);
  assert.deepEqual(loadOlderRequest(inbox, "invoice", { query: "invoice", exhausted: false }), {
    kind: "search",
    query: "invoice",
  });
  assert.equal(loadOlderRequest(inbox, "invoice", { query: "invoice", exhausted: true }), null);
  assert.equal(loadOlderRequest(inbox, "invoice", { query: "other", exhausted: false }), null);
  assert.deepEqual(loadOlderRequest({ kind: "z8l", bucket: "feed" }, "", null), { kind: "z8l" });
  // Primary pages the whole inbox (inbox-minus-other-categories locally),
  // not the CATEGORY_PERSONAL label categories-off mail does not carry.
  assert.deepEqual(loadOlderRequest({ kind: "tab", tab: "primary" }, "", null), { kind: "mailbox", mailbox: "inbox" });
  assert.deepEqual(loadOlderRequest({ kind: "tab", tab: "primary" }, "", null, ["updates", "social"]), {
    kind: "mailbox",
    mailbox: "inbox",
  });
  assert.deepEqual(loadOlderRequest({ kind: "tab", tab: "social" }, "", null), { kind: "tab", tab: "social" });
  assert.deepEqual(loadOlderRequest({ kind: "all" }, "", null), { kind: "all" });
  assert.equal(loadOlderRequest({ kind: "waiting" }, "", null), null);
  assert.equal(loadOlderRequest({ kind: "todo" }, "", null), null);
  assert.deepEqual(loadOlderRequest({ kind: "todo" }, "", null, [], "Label_todo"), { kind: "label", id: "Label_todo" });
  assert.equal(loadOlderRequest({ kind: "snoozed" }, "", null), null);
  assert.equal(loadOlderRequest({ kind: "scheduled" }, "", null), null);
  assert.equal(listPrefixKey({ kind: "tab", tab: "primary" }), "box:inbox");
  assert.equal(listPrefixKey({ kind: "tab", tab: "primary" }, ["promotions"]), "box:inbox");
  assert.equal(listPrefixKey({ kind: "tab", tab: "social" }), "box:tab:social");
  assert.equal(listPrefixKey({ kind: "todo" }, [], "Label_todo"), "label:Label_todo");
});

test("the oldest row asks Gmail for the next day, so that day is included", () => {
  const iso = new Date(2025, 3, 6, 12, 0, 0).toISOString();
  assert.equal(gmailBeforeDay(iso), "2025/04/07");
  assert.equal(gmailBeforeDay("not-a-date"), null);
});

test("a page of new rows lands below the loader, so the viewport is left alone", () => {
  const page = CONV_ROW_HEIGHT * OLDER_PAGE_ROWS;
  assert.ok(page > OLDER_NEAR_PX);
  const landed = olderFollowUp({ grew: true, misses: 3, gap: page });
  assert.equal(landed.misses, 0);
  assert.equal(landed.stalled, false);
  assert.equal(landed.again, false);
  const oneRow = olderFollowUp({ grew: true, misses: 0, gap: CONV_ROW_HEIGHT });
  assert.equal(oneRow.again, false);
  const stillOnLoader = olderFollowUp({ grew: false, misses: 2, gap: 0 });
  assert.equal(stillOnLoader.again, true);
});

test("a z8l bucket keeps walking inbox pages that did not show up, then stops at the cap", () => {
  const hidden = olderFollowUp({ grew: false, misses: 7, gap: 0 });
  assert.equal(hidden.again, true);
  assert.equal(hidden.stalled, false);
  assert.equal(hidden.misses, 8);
  const done = olderFollowUp({ grew: false, misses: OLDER_MISS_CAP - 1, gap: 0 });
  assert.equal(done.misses, OLDER_MISS_CAP);
  assert.equal(done.stalled, true);
  assert.equal(done.again, false);
});
