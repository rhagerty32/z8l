import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  attachmentsExceedGmailLimit,
  claimSendOnce,
  queuedSendRecovery,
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
  const cancel = sliceFn(store, "cancelScheduled(messageID: string", "deleteMessage(");
  assert.match(cancel, /cancelScheduledMail/);
  assert.match(cancel, /upsertScheduledSend/);
  assert.doesNotMatch(cancel, /console\.warn\("\[z8l\] cancel schedule failed"/);
});

test("sendNew resumes draft sync when durable queueing fails", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const sendNew = sliceFn(store, "sendNew(followUp?: ModifiedSendFollowUp)", "sendForward(");
  // The send protocol settles as failed: tombstones clear, sync resumes.
  assert.match(sendNew, /if \(queued\) commitSend\(\);\s*else finishComposeSend\(parkedComposeKey, false\)/);
  assert.match(sendNew, /beginDraftSend\(/);
  assert.match(sendNew, /gmailDraftIds: draftCandidates\.draftIds/);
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
  // During the undo window the toast says Queued (never Sent), offers
  // Undo, and counts the window down from the main-process deadline.
  assert.match(undo, /label: "Queued to send"/);
  assert.doesNotMatch(undo, /label: "Sent"/);
  assert.match(undo, /toastProgress: "countdown"/);
  assert.match(undo, /toastProgressMs: remainingMs/);
  assert.match(sidebar, /Unsend/);
  assert.match(sidebar, /unsend\(/);
});

test("Sent toast only after Gmail accepts, on both send paths", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const note = sliceFn(store, "function noteSendToastSent(", "function dropSendToast(");
  assert.match(note, /verb: "Sent", undoable: false/);
  const result = sliceFn(store, "function handleSendResult(", "function restoreDraftFromPayload(");
  assert.match(result, /event\.status === "sent"\) \{[\s\S]*noteSendToastSent\(event\.id\)/);
  const fire = sliceFn(store, "function fireGmailSend(", "function dropReplacedOptimistic(");
  assert.match(fire, /\.then\(\(result\) => \{[\s\S]*noteSendToastSent\(payload\.optimisticMessage\.id\)/);
  assert.match(fire, /dropSendToast\(payload\.optimisticMessage\.id\)/);
  // No path announces Sent at queue time (the review keyword used to).
  assert.doesNotMatch(store, /verb: `Sent/);
  const phase = sliceFn(store, "function patchSendToastPhase(", "function noteSendToastSent(");
  assert.match(phase, /verb: "Sending…"/);
  assert.match(phase, /undoable: false/);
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

test("claimSendOnce refuses a double-submit until the claim is released", () => {
  const claims = new Set<string>();
  assert.equal(claimSendOnce(claims, "forward:d1"), true, "first click claims");
  assert.equal(claimSendOnce(claims, "forward:d1"), false, "double-click refused");
  assert.equal(claimSendOnce(claims, "forward:d2"), true, "a different forward is unaffected");
  claims.delete("forward:d1");
  assert.equal(claimSendOnce(claims, "forward:d1"), true, "retry after settle works");
});

test("forward and reviewed sends claim exactly-once before minting ids", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const forward = sliceFn(store, "sendForward(input: {", "scheduleReply(conversationID: string");
  assert.match(forward, /claimSendOnce\(queueingSends, forwardKey\)/);
  assert.ok(
    forward.indexOf("claimSendOnce") < forward.indexOf("crypto.randomUUID()"),
    "claim must precede id minting or click two gets fresh ids",
  );
  assert.match(forward, /endQueueing\(forwardKey\)/);
  const reviewedNew = sliceFn(store, "sendReviewedNew() {", "reviewSendNow(id: string)");
  assert.match(reviewedNew, /claimSendOnce\(queueingSends, "review:new"\)/);
  assert.match(reviewedNew, /claimSendOnce\(queueingSends, key\)/);
  assert.match(reviewedNew, /publishing\.finally/);
});

test("boot recovery restores a send that failed while the queue list was in flight", () => {
  // Settled failed before recovery adopted it: no job existed to restore
  // the draft or raise the banner, so recovery must do it — from either
  // the listed state or the terminal result alone.
  assert.equal(queuedSendRecovery("failed", "failed"), "restore-failed");
  assert.equal(queuedSendRecovery("sending", "failed"), "restore-failed");
  assert.equal(queuedSendRecovery("queued", "failed"), "restore-failed");
  assert.equal(queuedSendRecovery("failed", undefined), "restore-failed");
  // Sent while listing: skip, never adopt a settled job.
  assert.equal(queuedSendRecovery("sending", "sent"), "skip");
  assert.equal(queuedSendRecovery("queued", "sent"), "skip");
  // Still live (or merely offline): adopt so undo/failure handling returns.
  assert.equal(queuedSendRecovery("queued", undefined), "adopt");
  assert.equal(queuedSendRecovery("sending", undefined), "adopt");
  assert.equal(queuedSendRecovery("sending", "offline"), "adopt");
  // The store wires the decision to draft restore + banner + ack.
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const recover = sliceFn(store, "async function recoverQueuedSends(", "function recordSendUndo(");
  assert.match(recover, /queuedSendRecovery\(record\.state, terminalSendResults\.get\(record\.id\)\?\.status\)/);
  assert.match(recover, /recovery === "restore-failed"[\s\S]*failedSendCount \+= 1[\s\S]*restoreDraftFromPayload\(record\.payload\)[\s\S]*ackFailedSend/);
  assert.doesNotMatch(recover, /if \(terminalSendResults\.has\(record\.id\)\) continue/);
});

test("failed and ambiguous restores raise the persistent sidebar notice", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  const result = sliceFn(store, "function handleSendResult(", "function restoreDraftFromPayload(");
  assert.match(result, /event\.status === "failed"[\s\S]*failedSendCount \+= 1/);
  const recover = sliceFn(store, "async function recoverQueuedSends(", "function recordSendUndo(");
  assert.match(recover, /failedSendCount \+= 1/);
  const sidebar = readFileSync(new URL("./components/Sidebar.tsx", import.meta.url), "utf8");
  assert.match(sidebar, /View draft/);
  assert.match(sidebar, /dismissFailedSends/);
  // Send now must not silently clear the notice.
  const flush = sliceFn(store, "flushSendQueue() {", "dismissFailedSends() {");
  assert.doesNotMatch(flush, /failedSendCount = 0/);
  // One surface only: no toast repeating the banner copy over it
  // (the offline toast in handleSendResult is a different event).
  assert.doesNotMatch(store, /may have gone through — check Sent/);
  assert.doesNotMatch(store, /may have sent before the app closed/);
  assert.doesNotMatch(recover, /pushActionToast/);
});

test("sendMail settles on Gmail accept; ingest runs in the background", () => {
  const worker = readFileSync(new URL("../electron/syncWorker.ts", import.meta.url), "utf8");
  const sendMail = sliceFn(worker, "async sendMail(payload: SendMailPayload)", "private async finishSentIngest(");
  assert.doesNotMatch(sendMail, /await this\.ingestSentThread/);
  assert.doesNotMatch(sendMail, /await this\.discardSentDraft/);
  assert.match(sendMail, /void this\.finishSentIngest\(/);
  assert.match(sendMail, /transport\.settled/);
  const finish = sliceFn(worker, "private async finishSentIngest(", "queueSend(payload: SendMailPayload");
  assert.match(finish, /await this\.ingestSentThread/);
  assert.match(finish, /accountGen/);
});
