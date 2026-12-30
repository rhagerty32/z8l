import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  attachmentsExceedGmailLimit,
  attachmentsFromSendPayload,
  composerHasToRecipient,
  composerSendBlockReason,
  reviewedRecipientLanes,
  scheduledBubbleLabel,
  stampPreferredFrom,
  threadingHeadersFromMessages,
} from "./sendFixes.ts";

test("stampPreferredFrom puts the chosen alias on a payload that omitted fromEmail", () => {
  const stamped = stampPreferredFrom({ kind: "reply", fromEmail: undefined }, "alias@example.com");
  assert.equal(stamped.fromEmail, "alias@example.com");
  const kept = stampPreferredFrom({ kind: "new", fromEmail: "keep@example.com" }, "alias@example.com");
  assert.equal(kept.fromEmail, "keep@example.com");
});

test("reviewedRecipientLanes keeps To and Cc apart", () => {
  const lanes = reviewedRecipientLanes({
    toEmails: ["to@example.com"],
    ccEmails: ["cc@example.com"],
    recipientEmails: ["to@example.com", "cc@example.com", "bcc@example.com"],
    bccEmails: ["bcc@example.com"],
  });
  assert.deepEqual(lanes, {
    to: ["to@example.com"],
    cc: ["cc@example.com"],
    bcc: ["bcc@example.com"],
  });
});

test("reviewedRecipientLanes does not dump every recipient into To when lanes are missing", () => {
  const lanes = reviewedRecipientLanes({
    recipientEmails: ["to@example.com", "cc@example.com"],
    bccEmails: [],
  });
  assert.deepEqual(lanes.to, ["to@example.com", "cc@example.com"]);
  assert.deepEqual(lanes.cc, []);
});

test("composerHasToRecipient requires a To address", () => {
  assert.equal(composerHasToRecipient({ to: [], cc: [], bcc: ["hidden@example.com"] }), false);
  assert.equal(composerHasToRecipient({ to: ["ada@example.com"], cc: [], bcc: [] }), true);
  assert.equal(composerHasToRecipient(undefined), true);
});

test("composerHasToRecipient accepts a typed To that is not a chip yet", () => {
  assert.equal(composerHasToRecipient({ to: [], cc: [], bcc: [] }, "ada@example.com"), true);
  assert.equal(composerHasToRecipient({ to: [], cc: [], bcc: [] }, "  "), false);
});

test("composerSendBlockReason names the missing send piece", () => {
  assert.equal(composerSendBlockReason({ hasTo: false, hasBody: true, oversized: false }), "Add a To address");
  assert.equal(composerSendBlockReason({ hasTo: true, hasBody: false, oversized: false }), "Write a message");
  assert.equal(
    composerSendBlockReason({ hasTo: true, hasBody: true, oversized: true }),
    "Remove the file that is too large for Gmail",
  );
  assert.equal(composerSendBlockReason({ hasTo: true, hasBody: true, oversized: false }), null);
});

test("attachmentsExceedGmailLimit flags a file over the Gmail cap", () => {
  assert.equal(attachmentsExceedGmailLimit([{ byteCount: 25 * 1024 * 1024 }]), false);
  assert.equal(attachmentsExceedGmailLimit([{ byteCount: 25 * 1024 * 1024 + 1 }]), true);
  assert.equal(attachmentsExceedGmailLimit([{ byteCount: 0 }]), false);
});

test("scheduledBubbleLabel shows scheduling and failure in the time slot", () => {
  assert.equal(scheduledBubbleLabel({ scheduling: true }), "Scheduling…");
  assert.equal(scheduledBubbleLabel({ failure: "gmail_404", scheduledAt: "2026-12-24T15:00:00.000Z" }), "Did not send");
  assert.match(scheduledBubbleLabel({ scheduledAt: "2026-12-24T15:00:00.000Z" }) ?? "", /^Sends /);
  assert.equal(scheduledBubbleLabel({}), null);
});

test("attachmentsFromSendPayload keeps local files for draft restore", () => {
  const files = attachmentsFromSendPayload([
    { filename: "notes.pdf", mimeType: "application/pdf", dataURL: "data:application/pdf;base64,QQ==" },
    { filename: "pic.png", mimeType: "image/png", fileURL: "file:///tmp/pic.png" },
  ]);
  assert.equal(files.length, 2);
  assert.equal(files[0]?.filename, "notes.pdf");
  assert.equal(files[0]?.dataURL, "data:application/pdf;base64,QQ==");
  assert.equal(files[1]?.fileURL, "file:///tmp/pic.png");
  assert.equal(files[1]?.kind, "image");
});

test("threadingHeadersFromMessages skips drafts and scheduled copies", () => {
  const headers = threadingHeadersFromMessages([
    { rfcMessageID: "one@z8l.app" },
    { rfcMessageID: "draft@z8l.app", isDraft: true },
    { rfcMessageID: "later@z8l.app", scheduledAt: "2026-12-24T00:00:00.000Z" },
    { rfcMessageID: "two@z8l.app" },
  ]);
  assert.equal(headers.inReplyTo, "two@z8l.app");
  assert.match(headers.references ?? "", /one@z8l.app/);
  assert.match(headers.references ?? "", /two@z8l.app/);
  assert.doesNotMatch(headers.references ?? "", /draft@z8l.app/);
  assert.doesNotMatch(headers.references ?? "", /later@z8l.app/);
});

function sliceFn(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0, `missing ${start}`);
  assert.ok(to > from, `missing ${end} after ${start}`);
  return source.slice(from, to);
}

test("durable send, schedule, and review payloads stamp the From alias", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const sendReply = sliceFn(store, "sendReply(conversationID: string", "sendReviewKeyword(");
  const sendNew = sliceFn(store, "sendNew(followUp?: ModifiedSendFollowUp)", "sendForward(");
  const scheduleReply = sliceFn(store, "scheduleReply(conversationID: string", "scheduleNew(");
  const scheduleNew = sliceFn(store, "scheduleNew(sendAt: string)", "undoMailbox(");
  assert.match(sendReply, /stampSend\(/);
  assert.match(sendNew, /stampSend\(/);
  assert.match(scheduleReply, /stampSend\(/);
  assert.match(scheduleNew, /stampSend\(/);
  assert.match(store, /queueSend\(stampSend\(job\.payload\)/);
});

test("scheduleReply and scheduleNew keep the draft until Gmail confirms", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const scheduleReply = sliceFn(store, "scheduleReply(conversationID: string", "scheduleNew(");
  const scheduleNew = sliceFn(store, "scheduleNew(sendAt: string)", "undoMailbox(");
  const replyFire = scheduleReply.indexOf("fireGmailSchedule");
  const replySuccess = scheduleReply.indexOf("onSuccess");
  assert.ok(replyFire >= 0 && replySuccess > replyFire, "scheduleReply must wait for Gmail");
  assert.match(scheduleReply, /onSuccess: \(result\) => \{[\s\S]*commitSchedule\(result\)/);
  assert.match(scheduleReply, /const commitSchedule[\s\S]*clearReplyDraftText/);
  const newFire = scheduleNew.indexOf("fireGmailSchedule");
  const newSuccess = scheduleNew.indexOf("onSuccess");
  assert.ok(newFire >= 0 && newSuccess > newFire, "scheduleNew must wait for Gmail");
  assert.match(scheduleNew, /onSuccess: \(result\) => \{[\s\S]*commitSchedule\(result\)/);
  assert.match(scheduleNew, /const commitSchedule[\s\S]*compose: emptyCompose/);
});

test("cancelScheduled restores the scheduled row when the worker cancel fails", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const cancel = sliceFn(store, "cancelScheduled(messageID: string)", "deleteMessage(");
  assert.match(cancel, /cancelScheduledMail/);
  assert.match(cancel, /upsertScheduledSend/);
  assert.doesNotMatch(cancel, /console\.warn\("\[z8l\] cancel schedule failed"/);
});

test("sendNew resumes draft sync when durable queueing fails", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const sendNew = sliceFn(store, "sendNew(followUp?: ModifiedSendFollowUp)", "sendForward(");
  assert.match(sendNew, /if \(queued\) commitSend\(\);\s*else \{[\s\S]*resumeGmailDraft\("compose:open"\)/);
});

test("review edit and retry keep To and Cc lanes", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const edit = sliceFn(store, "async function pushDraftAndNote(", "async function retryReviewed(");
  const retry = sliceFn(store, "async function retryReviewed(", "function syncReviewedFromWorker(");
  assert.match(edit, /reviewedRecipientLanes\(/);
  assert.match(retry, /reviewedRecipientLanes\(/);
  assert.doesNotMatch(edit, /to: message\.recipientEmails/);
  assert.doesNotMatch(retry, /to: message\.recipientEmails/);
});

test("reload restore keeps attachments from the queued payload", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const restore = sliceFn(store, "function restoreDraftFromPayload(", "async function recoverQueuedSends(");
  assert.match(restore, /attachmentsFromSendPayload/);
  assert.doesNotMatch(restore, /attachments: \[\]/);
});

test("send and schedule refuse a file over the Gmail cap", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const sendReply = sliceFn(store, "sendReply(conversationID: string", "sendReviewKeyword(");
  const sendNew = sliceFn(store, "sendNew(followUp?: ModifiedSendFollowUp)", "sendForward(");
  const scheduleReply = sliceFn(store, "scheduleReply(conversationID: string", "scheduleNew(");
  const scheduleNew = sliceFn(store, "scheduleNew(sendAt: string)", "undoMailbox(");
  for (const block of [sendReply, sendNew, scheduleReply, scheduleNew]) {
    assert.match(block, /attachmentsExceedGmailLimit/);
  }
});

test("queued send undo stays reachable from the toast and the sidebar", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const sidebar = readFileSync(new URL("./components/Sidebar.tsx", import.meta.url), "utf8");
  const undo = sliceFn(store, "function recordSendUndo(", "function recordScheduleUndo(");
  assert.match(undo, /silent: false/);
  // Toast lives for the remaining undo window (counted from the
  // main-process deadline), never past the point unsend stops working.
  assert.match(undo, /ttlMs: undoUntil \? Math\.max\(0, undoUntil - Date\.now\(\)\) : SEND_UNDO_MS/);
  assert.match(sidebar, /Unsend/);
  assert.match(sidebar, /unsend\(/);
});

test("schedule marks the thread busy until Gmail confirms", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const scheduleReply = sliceFn(store, "scheduleReply(conversationID: string", "scheduleNew(");
  const scheduleNew = sliceFn(store, "scheduleNew(sendAt: string)", "undoMailbox(");
  assert.match(scheduleReply, /markScheduling\(/);
  assert.match(scheduleNew, /markScheduling\(/);
  const failCheck = sliceFn(store, "function checkScheduledSendFailures(", "function applySnapshot(");
  assert.match(failCheck, /scheduleEpoch/);
});

test("new compose shows From in the existing address row", () => {
  const composer = readFileSync(new URL("./components/Composer.tsx", import.meta.url), "utf8");
  const composeNew = readFileSync(new URL("./components/ComposeNew.tsx", import.meta.url), "utf8");
  assert.match(composeNew, /FromPicker/);
  assert.match(composer, /commitPendingRecipients\(/);
  assert.match(composer, /composerSendBlockReason/);
});

test("new compose From keeps the chevron on the same row and one divider", () => {
  const css = readFileSync(new URL("./index.css", import.meta.url), "utf8");
  const fromBlock = css.match(/\.compose-from \{[^}]+\}/)?.[0] ?? "";
  const pickerBlock = css.match(/\.compose-fields \.compose-from \.composer-from-picker \{[^}]+\}/)?.[0] ?? "";
  assert.match(fromBlock, /border-bottom:\s*0/);
  assert.match(pickerBlock, /grid-template-columns:\s*56px auto auto/);
  assert.match(pickerBlock, /border-bottom:\s*1px solid/);
  assert.doesNotMatch(pickerBlock, /grid-template-columns:\s*56px minmax/);
});

test("the thread time slot uses the scheduled failure label", () => {
  const thread = readFileSync(new URL("./components/Thread.tsx", import.meta.url), "utf8");
  assert.match(thread, /scheduledBubbleLabel/);
  assert.match(thread, /scheduledSendForMessage/);
});
