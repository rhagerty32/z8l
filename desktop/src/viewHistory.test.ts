import test from "node:test";
import assert from "node:assert/strict";
import { emptyViewStack, listPlace, notePlace, settingsPlace, stepPlaceBack, stepPlaceForward, threadPlace } from "./viewHistory.ts";

test("back from a second thread returns to the list, not the first thread", () => {
  let stack = emptyViewStack();
  const list = listPlace("mailbox:inbox");
  stack = notePlace(stack, list);
  stack = notePlace(stack, threadPlace("mailbox:inbox", "a"));
  const backToList = stepPlaceBack(stack);
  assert.equal(backToList?.place.key, list.key);
  stack = notePlace(backToList!.stack, threadPlace("mailbox:inbox", "b"));
  assert.equal(stepPlaceBack(stack)?.place.key, list.key);
});

test("opening another thread from the one you are reading keeps that thread", () => {
  let stack = emptyViewStack();
  stack = notePlace(stack, listPlace("mailbox:inbox"));
  stack = notePlace(stack, threadPlace("mailbox:inbox", "a"));
  stack = notePlace(stack, threadPlace("mailbox:inbox", "b"));
  assert.equal(stepPlaceBack(stack)?.place.key, threadPlace("mailbox:inbox", "a").key);
});

test("a new page drops the forward list", () => {
  let stack = emptyViewStack();
  const list = listPlace("mailbox:inbox");
  stack = notePlace(stack, list);
  stack = notePlace(stack, threadPlace("mailbox:inbox", "a"));
  const back = stepPlaceBack(stack);
  const forward = stepPlaceForward(back!.stack);
  assert.equal(forward?.place.key, threadPlace("mailbox:inbox", "a").key);
  const branched = notePlace(back!.stack, threadPlace("mailbox:inbox", "b"));
  assert.deepEqual(branched.forward, []);
  assert.equal(stepPlaceBack(branched)?.place.key, list.key);
});

test("settings sections are pages, and leaving the way you came pops", () => {
  let stack = emptyViewStack();
  const list = listPlace("mailbox:inbox");
  stack = notePlace(stack, list);
  stack = notePlace(stack, settingsPlace("general"));
  stack = notePlace(stack, settingsPlace("accounts"));
  const toGeneral = stepPlaceBack(stack);
  assert.equal(toGeneral?.place.key, settingsPlace("general").key);
  const left = notePlace(toGeneral!.stack, list);
  assert.equal(left.current?.key, list.key);
  assert.equal(left.back.length, 0);
  assert.equal(left.forward.at(-1)?.key, settingsPlace("general").key);
});
