import assert from "node:assert/strict";
import test from "node:test";
import {
  candidateGroups,
  candidateMessageIDs,
  dedupeKey,
  hashTargets,
  hiddenButtonLabel,
  hiddenPopoverRows,
  hiddenRepeatsFor,
  isDedupeEligible,
  isHiddenInBubble,
  markDuplicates,
  partKeyOf,
  sameFileLine,
  sentTimesLabel,
  uniqueFilesInMessages,
} from "./attachmentDedupe.ts";
import type { Attachment, Message } from "./types.ts";

let n = 0;
function file(filename: string, byteCount: number, extra: Partial<Attachment> = {}): Attachment {
  n += 1;
  return {
    id: `att-${n}`,
    filename,
    byteCount,
    kind: "file",
    gmailAttachmentID: `ATT${n}`,
    partId: String(n),
    mimeType: filename.endsWith(".pdf") ? "application/pdf" : filename.endsWith(".ics") ? "text/calendar" : "image/png",
    ...extra,
  };
}

function msg(id: string, sentAt: string, attachments: Attachment[], extra: Partial<Message> = {}): Message {
  return {
    id: `local-${id}`,
    conversationID: "t1",
    from: `${id}@x.com`,
    sentAt,
    body: "",
    recipientEmails: [],
    attachments,
    gmailMessageID: `g-${id}`,
    ...extra,
  };
}

const keyOf = (m: Message, f: Attachment) => dedupeKey(f, m)!;
/** Hash every file the way the main process would: same label means same bytes. */
function hashes(entries: [Message, Attachment, string][]) {
  return Object.fromEntries(entries.map(([m, f, h]) => [keyOf(m, f), h.padEnd(64, "0")]));
}

test("same bytes with different file names is a repeat", () => {
  const a = file("Northline-SOW-v3.pdf", 2_100_000);
  const b = file("SOW v3 (1).pdf", 2_100_000);
  const m1 = msg("maya", "2026-11-30T16:00:00Z", [a]);
  const m2 = msg("dev", "2026-12-02T16:00:00Z", [b]);
  const index = markDuplicates([m1, m2], hashes([[m1, a, "aa"], [m2, b, "aa"]]));
  assert.equal(index.get(a.id)?.copies, 2);
  assert.equal(index.get(b.id)?.duplicateOf?.file.id, a.id);
  assert.equal(isHiddenInBubble(index.get(a.id)), false);
  assert.equal(isHiddenInBubble(index.get(b.id)), true);
});

test("same size and same name with different bytes is not a repeat", () => {
  const a = file("SOW.pdf", 2_100_000);
  const b = file("SOW.pdf", 2_100_000);
  const m1 = msg("maya", "2026-11-30T16:00:00Z", [a]);
  const m2 = msg("maya2", "2026-12-01T16:00:00Z", [b]);
  assert.equal(candidateGroups([m1, m2]).length, 1, "size and type make it a candidate to hash");
  const index = markDuplicates([m1, m2], hashes([[m1, a, "aa"], [m2, b, "bb"]]));
  assert.equal(index.size, 0);
  assert.equal(uniqueFilesInMessages([m1, m2], index).length, 2);
});

test("nothing is hidden on a guess: candidates with no hash yet render normally", () => {
  const a = file("deck.pdf", 5000);
  const b = file("deck.pdf", 5000);
  const m1 = msg("a", "2026-11-30T16:00:00Z", [a]);
  const m2 = msg("b", "2026-12-01T16:00:00Z", [b]);
  assert.equal(markDuplicates([m1, m2], {}).size, 0);
  const one = markDuplicates([m1, m2], hashes([[m1, a, "aa"]]));
  assert.equal(one.size, 0, "a hash for only one of two is still unconfirmed");
  assert.deepEqual(
    hashTargets([m1, m2], hashes([[m1, a, "aa"]])).map((t) => t.file.id),
    [b.id],
  );
});

test("calendar invites are never repeats, even with the same name, size and bytes", () => {
  const a = file("invite.ics", 900);
  const b = file("invite.ics", 900);
  const c = file("meeting.vcs", 900, { mimeType: undefined });
  const m1 = msg("a", "2026-11-30T16:00:00Z", [a]);
  const m2 = msg("b", "2026-12-01T16:00:00Z", [b, c]);
  assert.equal(isDedupeEligible(a, m1), false);
  assert.equal(isDedupeEligible(c, m2), false);
  assert.equal(candidateGroups([m1, m2]).length, 0);
  assert.equal(markDuplicates([m1, m2], hashes([[m1, a, "aa"], [m2, b, "aa"]])).size, 0);
  // Octet-stream invites are caught by extension, and calendar MIME types without an extension by type.
  const d = file("invite", 900, { mimeType: "text/calendar; method=REQUEST" });
  assert.equal(isDedupeEligible(d, m2), false);
});

test("junk or hidden chips are ignored when the caller says so", () => {
  const a = file("~WRD0001.jpg", 4000);
  const b = file("~WRD0001.jpg", 4000);
  const m1 = msg("a", "2026-11-30T16:00:00Z", [a]);
  const m2 = msg("b", "2026-12-01T16:00:00Z", [b]);
  const ignore = (f: Attachment) => f.filename.startsWith("~WRD");
  assert.equal(candidateGroups([m1, m2], ignore).length, 0);
  assert.equal(markDuplicates([m1, m2], hashes([[m1, a, "aa"], [m2, b, "aa"]]), ignore).size, 0);
  assert.equal(uniqueFilesInMessages([m1, m2], new Map(), ignore).length, 0);
});

test("drafts, scheduled, outgoing-with-local-bytes and non-Gmail files are never touched", () => {
  const a = file("a.pdf", 100);
  assert.equal(isDedupeEligible(a, msg("a", "2026-11-30T16:00:00Z", [a], { isDraft: true })), false);
  assert.equal(isDedupeEligible(a, msg("a", "2026-11-30T16:00:00Z", [a], { scheduledAt: "2026-12-30T16:00:00Z" })), false);
  assert.equal(isDedupeEligible(a, msg("a", "2026-11-30T16:00:00Z", [a], { gmailMessageID: undefined })), false);
  assert.equal(isDedupeEligible(file("a.pdf", 100, { dataURL: "data:application/pdf;base64,AA==" }), msg("a", "2026-11-30T16:00:00Z", [])), false);
  assert.equal(isDedupeEligible(file("a.pdf", 100, { fileURL: "file:///a.pdf" }), msg("a", "2026-11-30T16:00:00Z", [])), false);
  assert.equal(isDedupeEligible(file("a.pdf", 0), msg("a", "2026-11-30T16:00:00Z", [])), false);
  assert.equal(isDedupeEligible(file("a.pdf", 100, { gmailAttachmentID: undefined }), msg("a", "2026-11-30T16:00:00Z", [])), false);
  assert.equal(isDedupeEligible(a, msg("a", "2026-11-30T16:00:00Z", [a])), true);
});

test("the oldest occurrence is the original, whatever order the messages arrive in", () => {
  const late = file("late.pdf", 700);
  const early = file("early.pdf", 700);
  const mLate = msg("late", "2026-12-05T16:00:00Z", [late]);
  const mEarly = msg("early", "2026-12-01T16:00:00Z", [early]);
  const index = markDuplicates([mLate, mEarly], hashes([[mLate, late, "cc"], [mEarly, early, "cc"]]));
  assert.equal(index.get(early.id)?.copies, 2);
  assert.equal(index.get(late.id)?.duplicateOf?.message.id, mEarly.id);
});

test("an original sends list is one entry per message, oldest first, and counts messages not parts", () => {
  const a = file("a.pdf", 700);
  const b = file("b.pdf", 700);
  const b2 = file("b2.pdf", 700);
  const c = file("c.pdf", 700);
  const m1 = msg("1", "2026-11-30T16:00:00Z", [a]);
  const m2 = msg("2", "2026-12-01T16:00:00Z", [b, b2]);
  const m3 = msg("3", "2026-12-02T16:00:00Z", [c]);
  const index = markDuplicates(
    [m1, m2, m3],
    hashes([[m1, a, "dd"], [m2, b, "dd"], [m2, b2, "dd"], [m3, c, "dd"]]),
  );
  const original = index.get(a.id)!;
  assert.equal(original.copies, 3);
  assert.deepEqual(original.sends.map((s) => s.message.id), [m1.id, m2.id, m3.id]);
  assert.equal(index.get(b.id)?.inMessage, 2, "the repeat attached twice keeps its ×2");
  assert.equal(index.get(b2.id)?.hidden, true);
  assert.equal(sentTimesLabel(original.copies), "Sent 3 times");
  const unique = uniqueFilesInMessages([m1, m2, m3], index);
  assert.equal(unique.length, 1);
  assert.equal(unique[0]!.copies, 3);
  assert.equal(unique[0]!.sends!.length, 3);
});

test("two copies in the same message become one card marked ×2, with nothing to reveal", () => {
  const a = file("Q4-forecast.pdf", 1_000_000);
  const b = file("Q4-forecast.pdf", 1_000_000);
  const m = msg("dev", "2026-12-03T16:00:00Z", [a, b]);
  const index = markDuplicates([m], hashes([[m, a, "ee"], [m, b, "ee"]]));
  assert.equal(index.get(a.id)?.inMessage, 2);
  assert.equal(index.get(a.id)?.copies, 1, "sent once, so no Sent N times");
  assert.equal(isHiddenInBubble(index.get(b.id)), true);
  assert.deepEqual(hiddenRepeatsFor(m, index), [], "no (hidden) button: there is no earlier message to point at");
  const unique = uniqueFilesInMessages([m], index);
  assert.equal(unique.length, 1);
  assert.equal(unique[0]!.inMessage, 2);
  assert.equal(unique[0]!.copies, undefined);
});

test("a repeat of the newer same-name file points at that file, not the oldest of the name", () => {
  const sowA = file("Northline-SOW-v3.pdf", 2_100_000);
  const sowB = file("Northline-SOW-v3.pdf", 2_100_000);
  const sowBagain = file("Northline-SOW-v3.pdf", 2_100_000);
  const m1 = msg("maya", "2026-11-30T16:00:00Z", [sowA]);
  const m4 = msg("maya4", "2026-12-01T16:00:00Z", [sowB]);
  const m7 = msg("dev", "2026-12-04T16:00:00Z", [sowBagain]);
  const index = markDuplicates([m1, m4, m7], hashes([[m1, sowA, "aa"], [m4, sowB, "bb"], [m7, sowBagain, "bb"]]));
  assert.equal(index.get(sowBagain.id)?.duplicateOf?.message.id, m4.id);
  assert.equal(index.get(sowA.id), undefined);
});

test("forwards that change the MIME label or the extension case are still candidates", () => {
  const a = file("deck.pdf", 3000);
  const b = file("deck copy.PDF", 3000, { mimeType: "application/octet-stream" });
  const j1 = file("pic.jpg", 4000, { mimeType: "image/jpeg" });
  const j2 = file("pic.jpeg", 4000, { mimeType: "image/jpeg" });
  const m1 = msg("a", "2026-11-30T16:00:00Z", [a, j1]);
  const m2 = msg("b", "2026-12-01T16:00:00Z", [b, j2]);
  const groups = candidateGroups([m1, m2]);
  assert.equal(groups.length, 2);
  const lone = file("other.pdf", 3001);
  assert.equal(candidateGroups([m1, msg("c", "2026-12-02T16:00:00Z", [lone])]).length, 0, "different size is never a candidate");
});

test("hash keys use the Gmail part id and fall back to name and size", () => {
  const withPart = file("a.pdf", 10, { partId: "1.2" });
  const without = file("a.pdf", 10, { partId: undefined });
  const m = msg("a", "2026-11-30T16:00:00Z", []);
  assert.equal(partKeyOf(withPart), "1.2");
  assert.equal(partKeyOf(without), "a.pdf|10");
  assert.equal(dedupeKey(withPart, m), "g-a|1.2");
  assert.equal(dedupeKey(withPart, msg("a", "x", [], { gmailMessageID: undefined })), null);
});

test("candidateMessageIDs lists only messages that have a same-size twin", () => {
  const a = file("a.pdf", 10);
  const b = file("b.pdf", 10);
  const c = file("c.pdf", 11);
  const m1 = msg("1", "2026-11-30T16:00:00Z", [a]);
  const m2 = msg("2", "2026-12-01T16:00:00Z", [b]);
  const m3 = msg("3", "2026-12-02T16:00:00Z", [c]);
  assert.deepEqual(candidateMessageIDs([m1, m2, m3]).sort(), ["g-1", "g-2"]);
});

test("files over 10 MB are never sent to the background hasher", () => {
  const a = file("big.zip", 12_000_000, { mimeType: "application/zip" });
  const b = file("big.zip", 12_000_000, { mimeType: "application/zip" });
  const m1 = msg("1", "2026-11-30T16:00:00Z", [a]);
  const m2 = msg("2", "2026-12-01T16:00:00Z", [b]);
  assert.equal(candidateGroups([m1, m2]).length, 1);
  assert.equal(hashTargets([m1, m2], {}).length, 0);
});

test("the (hidden) popover lists one row per original with the exact copy", () => {
  const original = file("Northline-SOW-v3.pdf", 2_100_000);
  const renamed = file("SOW v3 (1).pdf", 2_100_000);
  const renamed2 = file("SOW v3 (2).pdf", 2_100_000);
  const m1 = { ...msg("maya", "2026-11-30T16:00:00Z", [original]), from: "maya@x.com" };
  const m3 = msg("dev", "2026-12-02T16:00:00Z", [renamed, renamed2]);
  const index = markDuplicates([m1, m3], hashes([[m1, original, "aa"], [m3, renamed, "aa"], [m3, renamed2, "aa"]]));
  const repeats = hiddenRepeatsFor(m3, index);
  assert.equal(repeats.length, 1, "two repeats of one original share a row");
  const rows = hiddenPopoverRows(repeats, () => "Maya");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.name, "Northline-SOW-v3.pdf");
  assert.equal(rows[0]!.times, "\u00d72");
  assert.match(rows[0]!.why, /^Same file Maya sent [A-Z][a-z]{2} \d{1,2}$/);
  assert.equal(rows[0]!.sentAs, "Sent here as \u201cSOW v3 (1).pdf\u201d");
  assert.equal(rows[0]!.original.message.id, m1.id, "jump, preview and download all target the original");
  assert.equal(hiddenRepeatsFor(m1, index).length, 0, "the original's own message has no (hidden) button");
});

test("an unrenamed repeat has no 'Sent here as' line and no ×2", () => {
  const a = file("a.pdf", 10);
  const b = file("a.pdf", 10);
  const m1 = msg("1", "2026-11-30T16:00:00Z", [a]);
  const m2 = msg("2", "2026-12-01T16:00:00Z", [b]);
  const index = markDuplicates([m1, m2], hashes([[m1, a, "aa"], [m2, b, "aa"]]));
  const [row] = hiddenPopoverRows(hiddenRepeatsFor(m2, index), () => "Ann");
  assert.equal(row!.sentAs, null);
  assert.equal(row!.times, null);
});

test("the button copy matches the handoff", () => {
  assert.deepEqual(hiddenButtonLabel(1), {
    title: "1 attachment already in this conversation",
    aria: "1 hidden attachment, already in this conversation. Show",
  });
  assert.deepEqual(hiddenButtonLabel(2), {
    title: "2 attachments already in this conversation",
    aria: "2 hidden attachments, already in this conversation. Show",
  });
  assert.match(sameFileLine("Maya", "2026-11-30T19:00:00Z"), /^Same file Maya sent Nov (29|30)$/);
});

test("with no attachments or no hashes the index is empty and the list is unchanged", () => {
  const m = msg("1", "2026-11-30T16:00:00Z", []);
  assert.equal(markDuplicates([m], {}).size, 0);
  const a = file("a.pdf", 10);
  const m2 = msg("2", "2026-12-01T16:00:00Z", [a]);
  assert.deepEqual(uniqueFilesInMessages([m, m2], new Map()).map((f) => f.file.id), [a.id]);
});
