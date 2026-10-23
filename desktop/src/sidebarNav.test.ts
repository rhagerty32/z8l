import assert from "node:assert/strict";
import test from "node:test";
import { sidebarKeyAction, sidebarStops, type SidebarGroupModel } from "./sidebarNav.ts";

const groups: SidebarGroupModel[] = [
  {
    id: "views",
    label: "Go to",
    collapsed: false,
    items: [
      { id: "view:imbox", label: "Imbox" },
      { id: "view:feed", label: "Feed" },
    ],
  },
  {
    id: "boxes",
    label: "Mailboxes",
    collapsed: false,
    items: [
      { id: "box:drafts", label: "Drafts" },
      { id: "box:spam", label: "Spam" },
    ],
  },
];

test("sidebar stops include group headers, rows, and the account", () => {
  const stops = sidebarStops(groups);
  assert.deepEqual(
    stops.map((stop) => stop.id),
    ["header:views", "view:imbox", "view:feed", "header:boxes", "box:drafts", "box:spam", "account"],
  );
});

test("collapsed groups keep the header and hide their rows", () => {
  const stops = sidebarStops([{ ...groups[0], collapsed: true }, groups[1]]);
  assert.deepEqual(
    stops.map((stop) => stop.id),
    ["header:views", "header:boxes", "box:drafts", "box:spam", "account"],
  );
});

test("arrows and j/k move between mailboxes and wrap through the account", () => {
  const stops = sidebarStops(groups);
  const down = sidebarKeyAction(stops, "view:feed", { key: "j" });
  assert.equal(down.handled, true);
  assert.deepEqual(down.command, { type: "move", id: "header:boxes" });
  const up = sidebarKeyAction(stops, "account", { key: "ArrowUp" });
  assert.deepEqual(up.command, { type: "move", id: "box:spam" });
  const wrap = sidebarKeyAction(stops, "account", { key: "ArrowDown" });
  assert.deepEqual(wrap.command, { type: "move", id: "header:views" });
  const kay = sidebarKeyAction(stops, "view:imbox", { key: "K" });
  assert.deepEqual(kay.command, { type: "move", id: "header:views" });
});

test("enter opens, left collapses, right expands, and escape goes back", () => {
  const stops = sidebarStops(groups);
  assert.deepEqual(sidebarKeyAction(stops, "box:drafts", { key: "Enter" }).command, { type: "open" });
  assert.deepEqual(sidebarKeyAction(stops, "box:drafts", { key: "ArrowLeft" }).command, { type: "collapse" });
  assert.deepEqual(sidebarKeyAction(stops, "header:boxes", { key: "ArrowRight" }).command, { type: "expand" });
  assert.deepEqual(sidebarKeyAction(stops, "account", { key: "ArrowLeft" }).command, { type: "noop" });
  assert.deepEqual(sidebarKeyAction(stops, "view:imbox", { key: "Escape" }).command, { type: "back" });
});

test("the go leader is left alone until a typeahead is already underway", () => {
  const stops = sidebarStops(groups);
  const go = sidebarKeyAction(stops, "view:imbox", { key: "g" }, "", ["g"]);
  assert.equal(go.handled, false);
  assert.equal(go.buffer, "");
  const continued = sidebarKeyAction(stops, "view:imbox", { key: "g" }, "re", ["g"]);
  assert.equal(continued.handled, true);
  const drafts = sidebarKeyAction(stops, "view:imbox", { key: "d" }, "", ["g"]);
  assert.deepEqual(drafts.command, { type: "move", id: "box:drafts" });
});

test("sidebar typeahead jumps to a mailbox and ignores chords", () => {
  const stops = sidebarStops(groups);
  const drafts = sidebarKeyAction(stops, "view:imbox", { key: "d" });
  assert.deepEqual(drafts.command, { type: "move", id: "box:drafts" });
  const spam = sidebarKeyAction(stops, "box:drafts", { key: "s" }, "");
  assert.deepEqual(spam.command, { type: "move", id: "box:spam" });
  const chord = sidebarKeyAction(stops, "view:imbox", { key: "k", meta: true });
  assert.equal(chord.handled, false);
});

test("shift j and shift k stay in the sidebar without moving", () => {
  const stops = sidebarStops(groups);
  const down = sidebarKeyAction(stops, "view:imbox", { key: "J", shift: true });
  assert.equal(down.handled, true);
  assert.deepEqual(down.command, { type: "noop" });
});
