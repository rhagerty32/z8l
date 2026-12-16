import assert from "node:assert/strict";
import test from "node:test";
import { listPreviewText, presentReactionPreview, type PreviewMessage } from "./reactionPreview.ts";

function message(partial: Partial<PreviewMessage> & Pick<PreviewMessage, "id" | "body">): PreviewMessage {
  return partial;
}

test("a reaction preview is the emoji and the message it points at", () => {
  const target = message({
    id: "m1",
    body: "This is another test",
    rfcMessageID: "<target@x>",
  });
  const reaction = message({
    id: "m2",
    body: "😃\n\nRyan Hagerty reacted via Gmail",
    rfcMessageID: "<reaction@x>",
    reaction: { emoji: "😃", to: "<target@x>" },
  });
  assert.equal(listPreviewText([target, reaction]), "😃 “This is another test”");
});

test("a reaction notice with a quoted reply keeps that reply", () => {
  const reaction = message({
    id: "m2",
    body: "👍 Robert Zorabedian reacted via Gmail On Wed, Nov 18, 2026 at 11:32 AM Ryan Hagerty <ryan@spotparking.com> wrote: Yeah externally is probably.",
    reaction: { emoji: "👍" },
  });
  assert.equal(listPreviewText([reaction]), "👍 “Yeah externally is probably.”");
});

test("a stored via-z8l notice drops the channel", () => {
  assert.equal(presentReactionPreview("👍 Cooper Young reacted via z8l"), "👍");
});

test("a name-reacted-to notice becomes the emoji and the quote", () => {
  assert.equal(
    presentReactionPreview('Joseph reacted 🙌 to "Brethren, just a heads up on finding your sustaining scr…"'),
    "🙌 “Brethren, just a heads up on finding your sustaining scr…”",
  );
});

test("a normal preview stays the message text", () => {
  assert.equal(listPreviewText([message({ id: "m1", body: "See you Monday" })]), "See you Monday");
  assert.equal(presentReactionPreview("See you Monday"), "See you Monday");
});
