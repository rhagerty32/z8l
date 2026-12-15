import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import {
  addressBookWithMention,
  ccAfterMentionEdit,
  mentionChipHtml,
  mentionChoices,
  mentionQuery,
  removeMentionBesideCaret,
} from "./mentions.ts";
import type { Person } from "./types.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  DOMParser: win.DOMParser,
  Node: win.Node,
  HTMLElement: win.HTMLElement,
  Text: win.Text,
});

const maya: Person = {
  name: "Maya Chen",
  email: "maya@northline.co",
  initials: "MC",
  color: "green",
  lastEmailedAt: "2026-06-01T00:00:00.000Z",
};

const jordan: Person = {
  name: "Jordan Ellis",
  email: "jordan@ellis.co",
  initials: "JE",
  color: "blue",
};

test("an @ after a space is a mention, and an address in a word is not", () => {
  assert.deepEqual(mentionQuery("ask @may", 8), { query: "may", start: 4, end: 8 });
  assert.deepEqual(mentionQuery("ask @", 5), { query: "", start: 4, end: 5 });
  assert.equal(mentionQuery("ryan@z8l.app", 12), null);
  assert.equal(mentionQuery("hi @maya there", 13), null);
  assert.deepEqual(mentionQuery("(@maya", 6), { query: "maya", start: 1, end: 6 });
});

test("the menu ranks known people and accepts a typed address", () => {
  const people = mentionChoices("ma", [jordan, maya]);
  assert.equal(people[0]?.email, "maya@northline.co");
  const typed = mentionChoices("sam@example.com", [maya]);
  assert.equal(typed[0]?.email, "sam@example.com");
  assert.equal(mentionChoices("sam@example.com", [maya], new Set(["sam@example.com"])).length, 0);
});

test("a mention chip is a mailto link with the person's name", () => {
  const html = mentionChipHtml(maya);
  assert.match(html, /class="z8l-mention"/);
  assert.match(html, /href="mailto:maya@northline.co"/);
  assert.match(html, /data-mention="maya@northline.co"/);
  assert.match(html, />Maya Chen<\/a> /);
  assert.match(html, /contenteditable="false"/);
});

test("deleting an @ name that added Cc removes that address, and an existing Cc stays", () => {
  const mayaChip = mentionChipHtml(maya, true);
  const jordanChip = mentionChipHtml(jordan, false);
  const book = { to: ["sam@example.com"], cc: ["maya@northline.co", "jordan@ellis.co"], bcc: [] };
  const withBoth = `Hi ${mayaChip}${jordanChip}`;
  const withoutMaya = `Hi ${jordanChip}`;
  assert.deepEqual(ccAfterMentionEdit(book, withBoth, withoutMaya), {
    to: ["sam@example.com"],
    cc: ["jordan@ellis.co"],
    bcc: [],
  });
  assert.deepEqual(ccAfterMentionEdit(book, withBoth, `Hi ${mayaChip}`).cc, [
    "maya@northline.co",
    "jordan@ellis.co",
  ]);
  assert.equal(ccAfterMentionEdit(book, withBoth, withBoth), book);
  const restored = ccAfterMentionEdit(
    { to: ["sam@example.com"], cc: ["jordan@ellis.co"], bcc: [] },
    withoutMaya,
    withBoth,
  );
  assert.deepEqual(restored.cc, ["jordan@ellis.co", "maya@northline.co"]);
});

test("a new mention is added to Cc, and an address already on the message stays put", () => {
  const book = { to: ["maya@northline.co"], cc: [], bcc: [] };
  assert.deepEqual(addressBookWithMention(book, "Jordan@ellis.co"), {
    to: ["maya@northline.co"],
    cc: ["jordan@ellis.co"],
    bcc: [],
  });
  assert.equal(addressBookWithMention(book, "maya@northline.co"), book);
  const copied = { to: [], cc: [], bcc: ["jordan@ellis.co"] };
  assert.equal(addressBookWithMention(copied, "jordan@ellis.co"), copied);
});

test("backspace after a mention removes the chip and its space", () => {
  document.body.innerHTML = `<div id="ed">Hi <a class="z8l-mention" href="mailto:maya@northline.co">Maya</a> </div>`;
  const editor = document.getElementById("ed") as HTMLElement;
  const space = editor.lastChild as Text;
  const range = document.createRange();
  range.setStart(space, space.data.length);
  range.collapse(true);
  const selection = window.getSelection();
  assert.ok(selection);
  selection.removeAllRanges();
  selection.addRange(range);
  assert.equal(removeMentionBesideCaret(editor, "back"), true);
  assert.equal(editor.querySelector(".z8l-mention"), null);
  assert.equal((editor.textContent ?? "").replace(/\u00a0/g, " ").trim(), "Hi");
});
