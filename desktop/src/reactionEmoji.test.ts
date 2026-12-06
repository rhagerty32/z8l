import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_REACTIONS,
  EMOJI_GROUPS,
  emojiName,
  placeEmojiPicker,
  quickReactions,
  searchEmoji,
  togglePin,
} from "./reactionEmoji.ts";

test("every emoji is listed once", () => {
  const seen = new Map<string, string>();
  for (const group of EMOJI_GROUPS) {
    for (const entry of group.emojis) {
      assert.equal(seen.has(entry.emoji), false, `${entry.emoji} is in ${seen.get(entry.emoji)} and ${group.id}`);
      seen.set(entry.emoji, group.id);
    }
  }
  assert.ok(seen.size > 100);
});

test("the quick row starts with the five defaults", () => {
  assert.deepEqual(quickReactions([]), [...DEFAULT_REACTIONS]);
});

test("a pin takes the first slot and the row stays five long", () => {
  assert.deepEqual(quickReactions(["🔥"]), ["🔥", "👍", "👎", "❤️", "😂"]);
});

test("pinning a default moves it forward without duplicating it", () => {
  assert.deepEqual(quickReactions(["🎉", "🎉"]), ["🎉", "👍", "👎", "❤️", "😂"]);
});

test("toggle pin adds to the front and removes on a second pass", () => {
  assert.deepEqual(togglePin([], "🔥"), ["🔥"]);
  assert.deepEqual(togglePin(["🔥", "⭐"], "❤️"), ["❤️", "🔥", "⭐"]);
  assert.deepEqual(togglePin(["🔥", "⭐"], "🔥"), ["⭐"]);
});

test("search matches every word in the name", () => {
  const joy = searchEmoji("tears joy").flatMap((group) => group.emojis.map((entry) => entry.emoji));
  assert.deepEqual(joy, ["😂"]);
  const thumbs = searchEmoji("thumbs").flatMap((group) => group.emojis.map((entry) => entry.emoji));
  assert.ok(thumbs.includes("👍"));
  assert.ok(thumbs.includes("👎"));
  assert.equal(searchEmoji("zzzz-not-an-emoji").length, 0);
  assert.equal(emojiName("🎉"), "party popper");
});

test("the picker prefers the right of the menu and flips left when it would clip", () => {
  const beside = placeEmojiPicker({ left: 20, right: 240, top: 80 }, 80, 292, 360, { width: 900, height: 700 });
  assert.equal(beside.left, 246);
  assert.equal(beside.top, 80);
  const flipped = placeEmojiPicker({ left: 600, right: 820, top: 40 }, 40, 292, 360, { width: 900, height: 700 });
  assert.equal(flipped.left, 600 - 292 - 6);
  const lifted = placeEmojiPicker({ left: 20, right: 240, top: 500 }, 500, 292, 360, { width: 900, height: 700 });
  assert.equal(lifted.top, 700 - 8 - 360);
});
