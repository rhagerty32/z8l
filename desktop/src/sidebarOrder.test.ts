import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SIDEBAR_MAILBOXES,
  mergeSidebarOrder,
  moveSidebarItem,
  navAfterHiding,
  orderSidebarItems,
  SIDEBAR_PAGES,
  sanitizeSidebarItems,
  sanitizeSidebarMailboxOrder,
  sanitizeSidebarSectionOrder,
  orderSidebarSections,
  DEFAULT_SIDEBAR_SECTIONS,
  setSidebarItem,
  sidebarItemOn,
  sidebarItemPatch,
  sidebarRowShown,
  sidebarPage,
  sidebarPageDetail,
  sidebarStopForNav,
  sidebarDropEdge,
  sidebarDropIndex,
} from "./sidebarOrder.ts";

test("saved mailbox order wins and unknown ids are dropped", () => {
  const items = ["view:imbox", "box:drafts", "box:archive", "box:snoozed"];
  assert.deepEqual(
    orderSidebarItems(items, ["box:snoozed", "nope", "box:drafts"], (id) => id),
    ["box:snoozed", "box:drafts", "view:imbox", "box:archive"],
  );
});

test("an empty save keeps the built-in order", () => {
  assert.deepEqual(orderSidebarItems(["a", "b"], [], (id) => id), ["a", "b"]);
});

test("moving a row uses the slot in the list that still contains it", () => {
  const ids = ["inbox", "drafts", "archive", "spam"];
  assert.deepEqual(moveSidebarItem(ids, "spam", 1), ["inbox", "spam", "drafts", "archive"]);
  assert.deepEqual(moveSidebarItem(ids, "inbox", 4), ["drafts", "archive", "spam", "inbox"]);
  assert.deepEqual(moveSidebarItem(ids, "drafts", 1), ids);
  assert.deepEqual(moveSidebarItem(ids, "drafts", 2), ids);
});

test("a hidden mailbox stays beside its old neighbor", () => {
  const visible = ["view:primary", "box:trash", "box:drafts", "box:archive", "box:spam", "box:snoozed", "box:scheduled"];
  assert.deepEqual(mergeSidebarOrder([], DEFAULT_SIDEBAR_MAILBOXES, visible), [
    "box:all",
    "view:primary",
    "view:todo",
    "view:updates",
    "view:social",
    "view:promotions",
    "view:forums",
    "box:sent",
    "box:trash",
    "box:drafts",
    "box:archive",
    "box:spam",
    "box:snoozed",
    "box:scheduled",
  ]);
});

test("the built-in order matches the sidebar before anyone drags it", () => {
  assert.deepEqual([...DEFAULT_SIDEBAR_MAILBOXES], [
    "box:all",
    "view:primary",
    "view:todo",
    "view:updates",
    "view:social",
    "view:promotions",
    "view:forums",
    "box:sent",
    "box:drafts",
    "box:archive",
    "box:spam",
    "box:trash",
    "box:snoozed",
    "box:scheduled",
  ]);
});

test("rows missing from a dragged order land at the end", () => {
  const ids = [...DEFAULT_SIDEBAR_MAILBOXES];
  const saved = ["box:trash", "view:primary", "box:drafts", "box:archive", "box:spam", "box:snoozed", "box:scheduled", "box:sent"];
  const ordered = orderSidebarItems(ids, saved, (id) => id);
  assert.deepEqual(ordered.slice(0, 8), saved);
  assert.deepEqual(ordered.slice(8), ["box:all", "view:todo", "view:updates", "view:social", "view:promotions", "view:forums"]);
});

test("defaults match today's sidebar: Sent starts off", () => {
  const off = SIDEBAR_PAGES.filter((page) => !page.defaultOn).map((page) => page.id);
  assert.deepEqual(off, ["box:sent"]);
  for (const page of SIDEBAR_PAGES) assert.equal(sidebarItemOn({}, page.id), page.defaultOn);
  assert.equal(sidebarItemOn({}, "label:unknown"), true);
});

test("external inboxes default on and hide like any other page", () => {
  const hubspot = sidebarPage("external:hubspot");
  assert.equal(hubspot?.group, "external");
  assert.equal(hubspot?.defaultOn, true);
  assert.equal(sidebarItemOn({}, "external:hubspot"), true);
  assert.deepEqual(setSidebarItem({}, "external:hubspot", false), { "external:hubspot": false });
  assert.equal(sidebarItemOn({ "external:hubspot": false }, "external:hubspot"), false);
  assert.deepEqual(sanitizeSidebarItems({ "external:hubspot": false }), { "external:hubspot": false });
  const gohighlevel = sidebarPage("external:gohighlevel");
  assert.equal(gohighlevel?.group, "external");
  assert.equal(gohighlevel?.defaultOn, true);
  assert.equal(sidebarItemOn({}, "external:gohighlevel"), true);
  assert.deepEqual(sanitizeSidebarItems({ "external:gohighlevel": false }), {
    "external:gohighlevel": false,
  });
});

test("Inbox can never be turned off", () => {
  assert.equal(sidebarPage("view:primary")?.lock, "Inbox can't be hidden.");
  assert.equal(sidebarItemOn({ "view:primary": false }, "view:primary"), true);
  assert.deepEqual(setSidebarItem({}, "view:primary", false), {});
  assert.deepEqual(sanitizeSidebarItems({ "view:primary": false }), {});
});

test("category row copy follows the fold-into-Inbox setting", () => {
  assert.equal(sidebarPage("box:sent")?.detail, "Off keeps sent mail in your Inbox.");
  assert.equal(sidebarPage("view:social")?.detail, "");
  assert.equal(sidebarPage("view:primary")?.detail, "Always on. Gmail’s Primary category.");
  const social = sidebarPage("view:social")!;
  const inbox = sidebarPage("view:primary")!;
  assert.equal(sidebarPageDetail(social, false), "");
  assert.equal(sidebarPageDetail(social, true), "Off keeps this mail in your Inbox.");
  assert.equal(sidebarPageDetail(inbox, false), "Always on. Gmail’s Primary category.");
  assert.match(sidebarPageDetail(inbox, true), /category tabs you hide/);
});

test("a hidden row stays hidden while it has a count", () => {
  assert.equal(sidebarRowShown(false), false);
  assert.equal(sidebarRowShown(true), true);
});

test("sidebarItems only stores what differs from default", () => {
  assert.deepEqual(setSidebarItem({}, "view:social", false), { "view:social": false });
  assert.deepEqual(setSidebarItem({}, "box:trash", false), { "box:trash": false });
  assert.deepEqual(setSidebarItem({}, "box:trash", true), {});
  assert.deepEqual(setSidebarItem({ "view:social": false }, "view:social", true), {});
  assert.deepEqual(setSidebarItem({ "view:social": false }, "box:spam", false), { "view:social": false, "box:spam": false });
});

test("a bad saved sidebarItems value is cleaned up", () => {
  assert.deepEqual(sanitizeSidebarItems(null), {});
  assert.deepEqual(sanitizeSidebarItems([]), {});
  assert.deepEqual(sanitizeSidebarItems("feed"), {});
  assert.deepEqual(
    sanitizeSidebarItems({ "view:social": false, "view:unread": "yes", "nope": false, "box:spam": true, "box:drafts": false }),
    { "view:social": false, "box:drafts": false },
  );
  assert.deepEqual(sanitizeSidebarItems({ "box:spaces": false }), { "group:spaces": false });
});

test("Hide then Undo puts the sidebar back exactly", () => {
  let items: Record<string, boolean> = {};
  const hide = sidebarItemPatch(items, "view:social", false);
  assert.deepEqual(hide, { sidebarItems: { "view:social": false } });
  items = "sidebarItems" in hide ? hide.sidebarItems : items;
  assert.equal(sidebarItemOn(items, "view:social"), false);
  const undo = sidebarItemPatch(items, "view:social", true);
  assert.deepEqual(undo, { sidebarItems: {} });
  const drafts = sidebarItemPatch({}, "box:drafts", false);
  assert.deepEqual(drafts, { sidebarItems: { "box:drafts": false } });
  assert.deepEqual(sidebarItemPatch({ "box:drafts": false }, "box:drafts", true), { sidebarItems: {} });
});

test("Sent uses the General switch, so the two can't disagree", () => {
  assert.deepEqual(sidebarItemPatch({}, "box:sent", true), { legacySentMailbox: true });
  assert.deepEqual(sidebarItemPatch({}, "box:sent", false), { legacySentMailbox: false });
});

test("hiding the page you are on sends you to the inbox, hiding another leaves you alone", () => {
  const home = { kind: "tab", tab: "primary" } as const;
  assert.deepEqual(navAfterHiding({ kind: "tab", tab: "social" }, "view:social", home), home);
  assert.deepEqual(navAfterHiding({ kind: "all" }, "box:all", home), home);
  assert.deepEqual(navAfterHiding({ kind: "label", id: "x" }, "group:labels", home), home);
  assert.equal(navAfterHiding({ kind: "tab", tab: "social" }, "box:drafts", home), null);
  assert.equal(navAfterHiding({ kind: "mailbox", mailbox: "drafts" }, "view:social", home), null);
});

test("every nav a sidebar row opens maps back to that row", () => {
  assert.equal(sidebarStopForNav({ kind: "waiting" }), "view:waiting");
  assert.equal(sidebarStopForNav({ kind: "todo" }), "view:todo");
  assert.equal(sidebarStopForNav({ kind: "all" }), "box:all");
  assert.equal(sidebarStopForNav({ kind: "snoozed" }), "box:snoozed");
  assert.equal(sidebarStopForNav({ kind: "scheduled" }), "box:scheduled");
  assert.equal(sidebarStopForNav({ kind: "tab", tab: "social" }), "view:social");
  assert.equal(sidebarStopForNav({ kind: "mailbox", mailbox: "trash" }), "box:trash");
});

test("mailbox order rejects anything that is not a sidebar mailbox", () => {
  assert.deepEqual(sanitizeSidebarMailboxOrder(["box:drafts", "label:dev", "box:drafts", 3, "box:trash"]), [
    "box:drafts",
    "box:trash",
  ]);
});

test("the drop slot is the row whose midpoint the pointer has not passed", () => {
  const rows = [
    { top: 0, height: 24 },
    { top: 24, height: 24 },
    { top: 48, height: 24 },
  ];
  assert.equal(sidebarDropIndex(rows, 10), 0);
  assert.equal(sidebarDropIndex(rows, 20), 1);
  assert.equal(sidebarDropIndex(rows, 80), 3);
  assert.equal(sidebarDropEdge(0, 3, 0), "before");
  assert.equal(sidebarDropEdge(1, 3, 0), null);
  assert.equal(sidebarDropEdge(2, 3, 3), "after");
});

test("sidebar sections default to external, spaces, labels and follow the saved order", () => {
  assert.deepEqual([...DEFAULT_SIDEBAR_SECTIONS], ["external", "spaces", "labels"]);
  assert.deepEqual(orderSidebarSections([]), ["external", "spaces", "labels"]);
  assert.deepEqual(orderSidebarSections(["labels", "external"]), ["labels", "external", "spaces"]);
  assert.deepEqual(sanitizeSidebarSectionOrder(["labels", "nope", "labels", "external", 3]), ["labels", "external"]);
  assert.deepEqual(sanitizeSidebarSectionOrder("labels"), []);
});

test("moving a visible section keeps a hidden section beside its neighbor", () => {
  // External hidden: drag Labels above Spaces. External keeps its slot
  // relative to Spaces, so unhiding it lands between Labels and Spaces.
  const moved = moveSidebarItem(["spaces", "labels"], "labels", 0);
  assert.deepEqual(mergeSidebarOrder([], DEFAULT_SIDEBAR_SECTIONS, moved), ["labels", "external", "spaces"]);
});
