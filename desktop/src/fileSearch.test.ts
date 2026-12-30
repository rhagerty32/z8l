import assert from "node:assert/strict";
import test from "node:test";
import {
  canAskGmailForFiles,
  fileQueryKey,
  fileSearchErrorText,
  fileTypeFromValue,
  fileTypeOf,
  hasFileCriteria,
  nameIndexes,
  parseFileQuery,
  railMatches,
  searchFiles,
  withType,
  withoutTypeToken,
  type FileSearchInput,
  type UniqueFiles,
} from "./fileSearch.ts";
import type { Attachment, Conversation, Message, Person } from "./types.ts";

const ME = "jordan@ellisdesign.co";
const people: Record<string, Person> = {
  [ME]: { name: "Jordan Ellis", email: ME, initials: "JE", color: "green" },
  "maya@northline.co": { name: "Maya Chen", email: "maya@northline.co", initials: "MC", color: "purple" },
  "kara@canyonrow.com": { name: "Kara Whitfield", email: "kara@canyonrow.com", initials: "KW", color: "orange" },
};

let seq = 0;
const att = (filename: string, extra: Partial<Attachment> = {}): Attachment => ({
  id: `a${++seq}`,
  filename,
  byteCount: 1000,
  kind: /\.(png|jpe?g)$/i.test(filename) ? "image" : "file",
  ...extra,
});

function mailbox(
  threads: { subject: string; from?: string; at?: string; files: (string | Attachment)[] }[],
): FileSearchInput & { messages: Record<string, Message[]> } {
  const conversations: Conversation[] = [];
  const messages: Record<string, Message[]> = {};
  threads.forEach((thread, i) => {
    const id = `c${i}`;
    const from = thread.from ?? "maya@northline.co";
    const at = thread.at ?? "2026-12-01T10:00:00-07:00";
    conversations.push({
      id,
      accountID: ME,
      mailbox: "inbox",
      inboxTab: "primary",
      subject: thread.subject,
      participantEmails: [ME, from],
      lastMessageAt: at,
      unread: false,
      localTitle: null,
      pinnedAt: null,
    });
    messages[id] = [
      {
        id: `${id}-m`,
        conversationID: id,
        from,
        sentAt: at,
        body: "",
        recipientEmails: [ME],
        attachments: thread.files.map((f) => (typeof f === "string" ? att(f) : f)),
      },
    ];
  });
  return { conversations, messages, people, account: { email: ME, displayName: "Jordan Ellis", color: "green" }, google: null };
}

/** Every file once, nothing hidden: the dedupe is tested in attachmentDedupe.test.ts. */
const all: UniqueFiles = (messages) => messages.flatMap((message) => message.attachments.map((file) => ({ file, message })));
const names = (input: FileSearchInput, query: string, uniq: UniqueFiles = all, key: unknown = null) =>
  searchFiles(input, query, uniq, key).hits.map((hit) => hit.file.filename);

test("a file's type comes from its extension, and an image with no extension is still an image", () => {
  assert.equal(fileTypeOf({ filename: "Lease.PDF", kind: "file" }), "pdf");
  assert.equal(fileTypeOf({ filename: "photo.heic", kind: "file" }), "image");
  assert.equal(fileTypeOf({ filename: "notes.md", kind: "file" }), "doc");
  assert.equal(fileTypeOf({ filename: "budget.numbers", kind: "file" }), "sheet");
  assert.equal(fileTypeOf({ filename: "bundle.zip", kind: "file" }), null);
  assert.equal(fileTypeOf({ filename: "scan", kind: "image" }), "image");
  assert.equal(fileTypeOf({ filename: "README", kind: "file" }), null);
});

test("type values accept plurals, short forms and unambiguous starts", () => {
  assert.equal(fileTypeFromValue("pdf"), "pdf");
  assert.equal(fileTypeFromValue("PDFs"), "pdf");
  assert.equal(fileTypeFromValue("photos"), "image");
  assert.equal(fileTypeFromValue("spreadsheet"), "sheet");
  assert.equal(fileTypeFromValue("ima"), "image");
  assert.equal(fileTypeFromValue("s"), "sheet");
  assert.equal(fileTypeFromValue("zip"), null);
  assert.equal(fileTypeFromValue(""), null);
});

test("a query splits into words and file operators", () => {
  const q = parseFileQuery('invoice "lease agreement" type:pdf from:Maya');
  assert.deepEqual(q.terms, ["invoice", "lease", "agreement"]);
  assert.equal(q.type, "pdf");
  assert.equal(q.from, "maya");
  assert.equal(q.fileOnly, true);
  assert.equal(parseFileQuery("invoice").fileOnly, false);
  assert.equal(parseFileQuery("filename:lease").filename, "lease");
  assert.equal(parseFileQuery("filename:lease").fileOnly, true);
});

test("operators a file cannot answer turn the Files section off; has:attachment is always true of a file", () => {
  assert.equal(hasFileCriteria(parseFileQuery("invoice label:work")), false);
  assert.equal(hasFileCriteria(parseFileQuery("invoice is:unread")), false);
  assert.equal(hasFileCriteria(parseFileQuery("invoice to:maya")), false);
  assert.equal(hasFileCriteria(parseFileQuery("has:attachment invoice")), true);
  assert.equal(hasFileCriteria(parseFileQuery("has:attachment")), false);
  assert.equal(hasFileCriteria(parseFileQuery("type:")), false);
  assert.equal(hasFileCriteria(parseFileQuery("type:zzz")), false);
  assert.equal(hasFileCriteria(parseFileQuery("type:pdf")), true);
  assert.equal(hasFileCriteria(parseFileQuery("re:invoice")), true);
});

test("the chips write and replace type: in the query", () => {
  assert.equal(withType("invoice", "pdf"), "invoice type:pdf ");
  assert.equal(withType("invoice type:pdf ", "sheet"), "invoice type:sheet ");
  assert.equal(withType("invoice type:pdf ", null), "invoice ");
  assert.equal(withType("", "image"), "type:image ");
  assert.equal(withType("type:pdf", null), "");
  assert.equal(withoutTypeToken("w-9 type:sheet  "), "w-9");
});

test("every word must hit the file name, the sender or the subject", () => {
  const box = mailbox([
    { subject: "Invoice 1042 is ready", from: "kara@canyonrow.com", files: ["Fieldwork-1042.pdf"] },
    { subject: "Brand refresh", files: ["Moodboard.png", "Invoice-118.pdf"] },
    { subject: "Lunch", files: ["menu.pdf"] },
  ]);
  assert.deepEqual(names(box, "invoice").sort(), ["Fieldwork-1042.pdf", "Invoice-118.pdf"]);
  // Name word + sender word.
  assert.deepEqual(names(box, "invoice maya"), ["Invoice-118.pdf"]);
  assert.deepEqual(names(box, "1042 kara"), ["Fieldwork-1042.pdf"]);
  assert.deepEqual(names(box, "menu zzz"), []);
  assert.deepEqual(names(box, "lunch"), ["menu.pdf"]);
});

test("a name hit at a word start outranks one inside a word, then sender, then subject; ties newest first", () => {
  const box = mailbox([
    { subject: "x", at: "2026-01-01T00:00:00Z", files: ["prelease.pdf"] },
    { subject: "x", at: "2026-02-01T00:00:00Z", files: ["lease.pdf"] },
    { subject: "x", at: "2026-03-01T00:00:00Z", from: "kara@canyonrow.com", files: ["a.pdf"] },
    { subject: "Lease renewal", at: "2026-04-01T00:00:00Z", files: ["b.pdf"] },
    { subject: "x", at: "2026-05-01T00:00:00Z", files: ["new-lease.pdf"] },
  ]);
  const hits = searchFiles(box, "lease", all).hits;
  assert.deepEqual(
    hits.map((h) => h.file.filename),
    ["new-lease.pdf", "lease.pdf", "prelease.pdf", "b.pdf"],
  );
  assert.deepEqual(
    hits.map((h) => h.score),
    [4, 4, 3, 1],
  );
  assert.equal(hits[0].byName, true);
  assert.equal(hits[3].byName, false);
  const bySender = searchFiles(box, "whitfield", all).hits;
  assert.deepEqual(bySender.map((h) => [h.file.filename, h.score]), [["a.pdf", 1.2]]);
});

test("type: and filename: narrow to files and add 2", () => {
  const box = mailbox([{ subject: "s", files: ["Lease.pdf", "Lease.docx", "Budget.xlsx", "photo.png"] }]);
  assert.deepEqual(names(box, "type:pdf"), ["Lease.pdf"]);
  assert.deepEqual(names(box, "type:sheet"), ["Budget.xlsx"]);
  assert.deepEqual(names(box, "lease type:doc"), ["Lease.docx"]);
  assert.deepEqual(names(box, "filename:lease").sort(), ["Lease.docx", "Lease.pdf"]);
  assert.equal(searchFiles(box, "lease type:pdf", all).hits[0].score, 4 + 2);
  assert.equal(searchFiles(box, "filename:lease", all).hits[0].byName, true);
  assert.deepEqual(names(box, "type:zzz"), []);
});

test("from: matches the sender's name or address; subject: the thread", () => {
  const box = mailbox([
    { subject: "Lease", from: "kara@canyonrow.com", files: ["lease.pdf"] },
    { subject: "Invoice", files: ["inv.pdf"] },
  ]);
  assert.deepEqual(names(box, "from:kara"), ["lease.pdf"]);
  assert.deepEqual(names(box, "from:whitfield pdf"), ["lease.pdf"]);
  assert.deepEqual(names(box, "from:maya.chen@northline.co pdf"), []);
  assert.deepEqual(names(box, "from:northline pdf"), ["inv.pdf"]);
  assert.deepEqual(names(box, "subject:lease pdf"), ["lease.pdf"]);
});

test("calendar invites are never results", () => {
  const box = mailbox([{ subject: "Kickoff", files: ["invite.ics", att("event.dat", { mimeType: "text/calendar" }), "agenda.pdf"] }]);
  assert.deepEqual(names(box, "kickoff"), ["agenda.pdf"]);
});

test("the dedupe decides what counts: a repeat the caller dropped is not a result", () => {
  const repeat = att("Invoice.pdf");
  const box = mailbox([{ subject: "Invoice", files: ["Invoice.pdf", repeat] }]);
  assert.equal(names(box, "invoice").length, 2);
  const dedupe: UniqueFiles = (messages) => {
    const seen = new Set<string>();
    return all(messages).filter(({ file }) => (seen.has(file.filename) ? false : (seen.add(file.filename), true)));
  };
  // A new dedupe (new hashes arrived) is a new key, so the thread is read again.
  assert.equal(names(box, "invoice", dedupe, "with-hashes").length, 1);
});

test("a thread is indexed once per version of its messages and again when the dedupe key changes", () => {
  const box = mailbox([{ subject: "s", files: ["a.pdf"] }]);
  let calls = 0;
  const counting: UniqueFiles = (messages) => {
    calls += 1;
    return all(messages);
  };
  searchFiles(box, "a", counting, "h1");
  searchFiles(box, "pdf", counting, "h1");
  searchFiles(box, "a.pdf", counting, "h1");
  assert.equal(calls, 1);
  searchFiles(box, "a", counting, "h2");
  assert.equal(calls, 2);
  // A synced change replaces the thread's message array, so it is indexed again.
  const next = { ...box, messages: { ...box.messages, c0: [...box.messages.c0] } };
  searchFiles(next, "a", counting, "h2");
  assert.equal(calls, 3);
});

test("limit trims the list but the total still counts every match", () => {
  const box = mailbox([{ subject: "s", files: Array.from({ length: 30 }, (_, i) => `scan-${i}.pdf`) }]);
  const found = searchFiles(box, "scan", all, null, 10);
  assert.equal(found.hits.length, 10);
  assert.equal(found.total, 30);
});

test("a file sent by you says You; a shared sender keeps the name from the message", () => {
  const box = mailbox([{ subject: "s", from: ME, files: ["mine.pdf"] }, { subject: "s", from: "noreply@billing.io", files: ["theirs.pdf"] }]);
  box.messages.c1[0].fromName = "Billing Robot";
  const hits = searchFiles(box, "pdf", all).hits;
  assert.equal(hits.find((h) => h.file.filename === "mine.pdf")?.sender, "You");
  assert.equal(hits.find((h) => h.file.filename === "theirs.pdf")?.sender, "Billing Robot");
});

test("a no-reply file sender uses this message's From name, not a sticky contact", () => {
  const box = mailbox([{ subject: "s", from: "no-reply@zoom.us", files: ["webinar.pdf"] }]);
  box.people = {
    ...box.people,
    "no-reply@zoom.us": {
      name: "ClickHouse Learning Team",
      email: "no-reply@zoom.us",
      initials: "CL",
      color: "gray",
      seenNames: ["ClickHouse Learning Team"],
    },
  };
  box.messages.c0[0].fromName = "HubSpot Academy Onboarding";
  const hits = searchFiles(box, "webinar", all).hits;
  assert.equal(hits[0]?.sender, "HubSpot Academy Onboarding");
});

test("highlight positions cover every occurrence of every word in the name", () => {
  assert.deepEqual(nameIndexes("Lease-lease.pdf", ["lease"]), [0, 1, 2, 3, 4, 6, 7, 8, 9, 10]);
  assert.deepEqual(nameIndexes("a.pdf", ["zzz", ""]), []);
  const box = mailbox([{ subject: "s", files: ["Northline-Logo.png"] }]);
  assert.deepEqual(searchFiles(box, "logo north", all).hits[0].indexes, [0, 1, 2, 3, 4, 10, 11, 12, 13]);
});

test("search stays fast across 5,000 threads", () => {
  const threads = Array.from({ length: 5000 }, (_, i) => ({
    subject: `Thread ${i} about project ${i % 97}`,
    from: i % 3 === 0 ? "kara@canyonrow.com" : "maya@northline.co",
    at: new Date(Date.UTC(2020 + (i % 7), i % 12, 1 + (i % 27))).toISOString(),
    files: i % 2 === 0 ? [`Invoice-${i}.pdf`, `photo-${i}.png`, `notes-${i}.docx`] : [`report-${i}.xlsx`],
  }));
  const box = mailbox(threads);
  const cold = performance.now();
  searchFiles(box, "invoice", all, "h");
  const coldMs = performance.now() - cold;
  const warm = performance.now();
  for (const query of ["invoice 4", "photo type:image", "report maya", "zzz", "filename:notes-12"]) searchFiles(box, query, all, "h");
  const warmMs = (performance.now() - warm) / 5;
  // Generous ceilings: this is a guard against an accidental O(n²), not a benchmark.
  assert.ok(coldMs < 1500, `first search over 5,000 threads took ${coldMs.toFixed(0)} ms`);
  assert.ok(warmMs < 150, `a search over 5,000 threads took ${warmMs.toFixed(0)} ms`);
});

test("the Files view filter matches name, type word or sender, and highlights only the name", () => {
  const pdf = att("Northline-Logo.pdf");
  assert.deepEqual(railMatches(pdf, "Maya Chen", ""), []);
  assert.deepEqual(railMatches(pdf, "Maya Chen", "logo"), [10, 11, 12, 13]);
  // A type word that only hits the extension is not highlighted.
  assert.deepEqual(railMatches(pdf, "Maya Chen", "pdf"), []);
  assert.deepEqual(railMatches(att("budget.xlsx"), "Maya Chen", "sheet"), []);
  assert.equal(railMatches(att("budget.xlsx"), "Maya Chen", "pdf"), null);
  assert.deepEqual(railMatches(pdf, "Maya Chen", "maya"), []);
  assert.deepEqual(railMatches(pdf, "Maya Chen", "logo maya"), [10, 11, 12, 13]);
  assert.equal(railMatches(pdf, "Maya Chen", "logo kara"), null);
  assert.equal(railMatches(pdf, "Maya Chen", "contract"), null);
  // Two letters are too short to count as a type word.
  assert.equal(railMatches(att("budget.xlsx"), "Maya Chen", "sh"), null);
});

test("Gmail is asked only for a signed-in mailbox and a query with something to find", () => {
  const live = { google: { email: "me@example.com" }, uiPreview: false };
  assert.equal(canAskGmailForFiles("invoice", live), true);
  assert.equal(canAskGmailForFiles("i", live), false);
  assert.equal(canAskGmailForFiles("type:pdf", live), true);
  assert.equal(canAskGmailForFiles("type:", live), false);
  assert.equal(canAskGmailForFiles("invoice label:work", live), false);
  assert.equal(canAskGmailForFiles("invoice", { google: null, uiPreview: false }), false);
  assert.equal(canAskGmailForFiles("invoice", { google: { email: "me@example.com" }, uiPreview: true }), false);
  assert.equal(fileQueryKey("  Invoice   TYPE:PDF "), "invoice type:pdf");
});

test("metadata-only threads: no files until the Gmail leg fills them in, then they are found", () => {
  const box = mailbox([{ subject: "Your 2025 lease, signed", from: "kara@canyonrow.com", at: "2024-12-09T15:02:00-07:00", files: [] }]);
  const [message] = box.messages.c0!;
  // As list sync stores it: a snippet, isPartial, attachments [].
  box.messages.c0 = [{ ...message!, isPartial: true, body: "Signed copy attached." }];
  assert.deepEqual(names(box, "lease"), []);
  assert.deepEqual(names(box, "type:pdf"), []);
  // As the "files" fetch stores it: still partial, now with the part names and Gmail ids.
  const pdf = att("Lease-2025-Unit-4B-signed.pdf", { mimeType: "application/pdf", gmailAttachmentID: "ANGjdPdf", gmailMessageID: "m1", byteCount: 411648 });
  box.messages.c0 = [{ ...message!, isPartial: true, body: "Signed copy attached.", attachments: [pdf] }];
  assert.deepEqual(names(box, "lease"), ["Lease-2025-Unit-4B-signed.pdf"]);
  assert.deepEqual(names(box, "type:pdf"), ["Lease-2025-Unit-4B-signed.pdf"]);
  assert.deepEqual(names(box, "whitfield type:pdf"), ["Lease-2025-Unit-4B-signed.pdf"]);
});

test("a failed Gmail check says why, in plain words", () => {
  assert.equal(fileSearchErrorText("Gmail is rate limited. Try again in a moment."), "Gmail is rate limited. Try again in a moment.");
  assert.equal(fileSearchErrorText("Quota exceeded for quota metric 'Queries'"), "Gmail is rate limited. Try again in a moment.");
  assert.equal(fileSearchErrorText("Gmail API 429: Too Many Requests"), "Gmail is rate limited. Try again in a moment.");
  assert.equal(fileSearchErrorText("Connect Google to search all mail"), "Connect Google to search all mail.");
  assert.equal(fileSearchErrorText("fetch failed"), "Check your connection and try again.");
  assert.equal(fileSearchErrorText("getaddrinfo ENOTFOUND gmail.googleapis.com"), "Check your connection and try again.");
  assert.equal(fileSearchErrorText("Gmail API 500: backendError"), "Try again in a moment.");
  assert.equal(fileSearchErrorText(null), "Try again in a moment.");
});
