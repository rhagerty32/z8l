import assert from "node:assert/strict";
import test from "node:test";
import { getActionToasts, resetActionToasts } from "./actionToast.ts";
import {
  PARSER_FLAG_CATEGORY_LABELS,
  type ParserFlagSnapshot,
} from "./parserFlagCapture.ts";
import {
  PARSER_FLAG_MENU,
  commitParserFlag,
  parserFlagCategoryFromHotkey,
  parserFlagDescription,
  parserFlagErrorMessage,
  parserFlagNeedsNote,
  parserFlagPayload,
} from "./parserFlagMenu.ts";
import type { ParserFlagSubmitPayload, ParserFlagSubmitResult } from "./desktopApi.ts";

function snapshot(): ParserFlagSnapshot {
  return {
    gmail_message_id: "18abc",
    rfc_message_id: "<id@mail.example>",
    sender_domain: "acme.com",
    subject: "Access details",
    raw_html: "<p>Hi</p>",
    plain_text: "Hi",
    quoted_body: null,
    signature_body: "--\nJane",
    parsed_html: "<p>Hi</p>",
    parsed_meta: {
      isRichLayout: false,
      plainFallback: false,
      from: "jane@acme.com",
      fromName: "Jane",
      listId: null,
      unsubscribe: null,
      sentAt: "2026-12-24T03:00:00.000Z",
      threadId: "t1",
      hasSmartCard: false,
      hasInvite: false,
    },
    hints: { hideSignature: true },
  };
}

test("the flag submenu lists the six parser_flags categories with 1–6 hotkeys", () => {
  assert.deepEqual(
    PARSER_FLAG_MENU.map((row) => [row.hotkey, row.category, row.label]),
    [
      ["1", "html", "HTML / formatting"],
      ["2", "quote", "Quoted reply"],
      ["3", "signature", "Signature"],
      ["4", "layout", "Layout / card"],
      ["5", "smart_card", "Smart card / chips"],
      ["6", "other", "Other"],
    ],
  );
  assert.equal(parserFlagCategoryFromHotkey("1"), "html");
  assert.equal(parserFlagCategoryFromHotkey("5"), "smart_card");
  assert.equal(parserFlagCategoryFromHotkey("6"), "other");
  assert.equal(parserFlagCategoryFromHotkey("7"), null);
  assert.equal(parserFlagCategoryFromHotkey("Enter"), null);
});

test("categories 1–5 use the menu label as description; Other needs a typed note", () => {
  assert.equal(parserFlagNeedsNote("signature"), false);
  assert.equal(parserFlagNeedsNote("other"), true);
  assert.equal(parserFlagDescription("html"), "HTML / formatting");
  assert.equal(parserFlagDescription("quote", "ignored for 1–5"), "Quoted reply");
  assert.equal(parserFlagDescription("other", "  signature mixed in  "), "signature mixed in");
  assert.equal(parserFlagDescription("other", "   "), null);
  assert.equal(parserFlagDescription("other"), null);
});

test("the IPC payload is an INSERT shape: snapshot + category + description, no correction", () => {
  const payload = parserFlagPayload(snapshot(), "layout", PARSER_FLAG_CATEGORY_LABELS.layout);
  assert.equal(payload.category, "layout");
  assert.equal(payload.description, "Layout / card");
  assert.equal(payload.gmail_message_id, "18abc");
  assert.equal(payload.raw_html, "<p>Hi</p>");
  assert.equal("correction" in payload, false);
});

test("commitParserFlag submits immediately for a named category and shows a success toast", async () => {
  resetActionToasts();
  const calls: ParserFlagSubmitPayload[] = [];
  const errors: string[] = [];
  const ok = await commitParserFlag(snapshot(), "signature", null, {
    submit: async (payload) => {
      calls.push(payload);
      return { ok: true, id: "row-1" };
    },
    onError: (message) => errors.push(message),
  });
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.category, "signature");
  assert.equal(calls[0]?.description, "Signature");
  assert.equal("correction" in (calls[0] ?? {}), false);
  assert.deepEqual(errors, []);
  const toasts = getActionToasts();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0]?.verb, "Flagged parsing issue");
  assert.equal(toasts[0]?.undoable, false);
  assert.equal(toasts[0]?.tone, undefined);
  resetActionToasts();
});

test("commitParserFlag for Other sends the typed note and refuses a blank one without IPC", async () => {
  const calls: ParserFlagSubmitPayload[] = [];
  const errors: string[] = [];
  const blank = await commitParserFlag(snapshot(), "other", "  ", {
    submit: async (payload) => {
      calls.push(payload);
      return { ok: true };
    },
    onError: (message) => errors.push(message),
  });
  assert.equal(blank, false);
  assert.equal(calls.length, 0);
  assert.deepEqual(errors, ["Describe what looks wrong."]);

  resetActionToasts();
  const ok = await commitParserFlag(snapshot(), "other", "chips overlapping the quote", {
    submit: async (payload) => {
      calls.push(payload);
      return { ok: true };
    },
    onError: (message) => errors.push(message),
  });
  assert.equal(ok, true);
  assert.equal(calls[0]?.category, "other");
  assert.equal(calls[0]?.description, "chips overlapping the quote");
  assert.equal(getActionToasts()[0]?.verb, "Flagged parsing issue");
  resetActionToasts();
});

test("a failed submit surfaces an error toast and no success toast", async () => {
  resetActionToasts();
  const result: ParserFlagSubmitResult = { ok: false, error: "not signed in" };
  const ok = await commitParserFlag(snapshot(), "html", null, {
    submit: async () => result,
  });
  assert.equal(ok, false);
  const toasts = getActionToasts();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0]?.tone, "error");
  assert.equal(toasts[0]?.verb, "Sign in with Google to flag a parsing issue.");
  assert.equal(toasts[0]?.undoable, false);
  resetActionToasts();
});

test("parserFlagErrorMessage covers offline, unconfigured, and auth", () => {
  assert.equal(parserFlagErrorMessage({ error: "x", offline: true }), "You're offline. Try again when you're connected.");
  assert.equal(parserFlagErrorMessage({ error: "x", unconfigured: true }), "Parser flags are not configured in this build.");
  assert.equal(parserFlagErrorMessage({ error: "Not signed in" }), "Sign in with Google to flag a parsing issue.");
  assert.equal(parserFlagErrorMessage({ error: "row rejected" }), "row rejected");
});
