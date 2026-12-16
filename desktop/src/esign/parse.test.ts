import test from "node:test";
import assert from "node:assert/strict";
import { esignDocumentTitle, esignInThread, esignListLine, esignMark, esignThreadNotice, parseEsignNotice, presentEsignList } from "./parse.ts";

const FROM = "esignature-noreply@google.com";
const FOOT = "Google LLC 1600 Amphitheatre Parkway, Mountain View, CA 94043. You received this email because you are involved in an eSignature on a file in Google Drive.";

function requestHtml(): string {
  return `
    <p style="color:#0B57D0"> New eSignature request</p>
    <span>You requested an eSignature on this document</span>
    <div class="reviewer-heads" aria-label="Ryan Hagerty (ryan@spotparking.com) requested an eSignature from 2 people">
      <div title="Ryan Hagerty (ryan@spotparking.com) requested an eSignature">
        <img src="https://lh3.googleusercontent.com/a-/photo1=s96-cc-rp" alt="Ryan Hagerty (ryan@spotparking.com) requested an eSignature"/>
      </div>
      <div aria-label="Cooper Young (cooper@spotparking.com) signature pending" title="Cooper Young (cooper@spotparking.com) signature pending" style="background-image: url(https://lh3.googleusercontent.com/a-/photo2=s64-cc-rp)"></div>
      <div aria-label="jgatt@evolutionpgs.com signature pending" style="background-image: url(https://lh3.googleusercontent.com/a/photo3=s64-cc-rp)"></div>
    </div>
    <a href="https://accounts.google.com/AccountChooser?continue=https://drive.google.com/file/d/FILE123/view?usp%3Ddrive_web&amp;Email=ryan@spotparking.com">Open</a>
  `;
}

test("a sent request lists the requester and each pending signer", () => {
  const notice = parseEsignNotice({
    from: FROM,
    fromName: "Ryan Hagerty (via Google Workspace eSignatures)",
    subject: 'eSignature request for "Hyatt Place Order Form MSA.docx - 12/16/26, 12:37\u202fPM"',
    body: `96 New eSignature request\n\nYou requested an eSignature on this document\n\nOpen\n\n${FOOT}`,
    html: requestHtml(),
  });
  assert.ok(notice);
  assert.equal(notice.state, "request");
  assert.equal(notice.title, "Hyatt Place Order Form MSA.docx");
  assert.equal(notice.youRequested, true);
  assert.equal(notice.needsYou, false);
  assert.equal(notice.statusLabel, "Waiting");
  assert.equal(notice.signerCount, 2);
  assert.equal(notice.summary, "You asked 2 people to sign.");
  assert.equal(notice.actionLabel, "Open");
  assert.match(notice.actionUrl ?? "", /drive\.google\.com\/file\/d\/FILE123/);
  assert.equal(notice.actionUrl?.includes("&Email="), true);
  const signers = notice.people.filter((person) => person.role !== "requester");
  assert.deepEqual(
    signers.map((person) => `${person.name}:${person.role}`),
    ["Cooper Young:pending", "jgatt@evolutionpgs.com:pending"],
  );
  assert.match(signers[0].photo ?? "", /photo2/);
});

test("one signature keeps the other signer pending", () => {
  const html = requestHtml()
    .replace(" New eSignature request", " eSignature signed")
    .replace("You requested an eSignature on this document", "jgatt@evolutionpgs.com has completed the eSignature request on this document")
    .replace('aria-label="jgatt@evolutionpgs.com signature pending"', 'aria-label="jgatt@evolutionpgs.com signed"');
  const notice = parseEsignNotice({
    from: FROM,
    fromName: "jgatt@evolutionpgs.com (via Google Workspace eSignatures)",
    subject: 'eSignature request for "Hyatt Place Order Form MSA.docx - 12/16/26, 12:37 PM"',
    body: `96 eSignature signed\n\njgatt@evolutionpgs.com has completed the eSignature request on this document\n\nOpen\n\n${FOOT}`,
    html,
  });
  assert.ok(notice);
  assert.equal(notice.state, "signed");
  assert.equal(notice.statusLabel, "In progress");
  assert.equal(notice.summary, "jgatt@evolutionpgs.com signed. 1 person still needs to sign.");
  assert.equal(esignListLine(notice), "jgatt@evolutionpgs.com signed");
  assert.equal(notice.people.find((person) => person.email === "jgatt@evolutionpgs.com")?.role, "signed");
});

test("Open to sign means this copy still needs the reader", () => {
  const notice = parseEsignNotice({
    from: FROM,
    fromName: "Cooper Young (via Google Workspace eSignatures)",
    subject: 'eSignature request for "Board Consent (OCT 2026) - 11/10/26, 5:28 PM"',
    body: `96 eSignature signed Cooper Young (cooper@spotparking.com) has completed the eSignature request on this document +2 Open to sign ${FOOT}`,
  });
  assert.ok(notice);
  assert.equal(notice.state, "signed");
  assert.equal(notice.needsYou, true);
  assert.equal(notice.statusLabel, "Needs you");
  assert.match(notice.summary, /Your signature is still needed/);
  assert.equal(notice.actionLabel, "Open to sign");
  assert.equal(notice.title, "Board Consent (OCT 2026)");
});

test("a signer request keeps the note and the Sign button", () => {
  const notice = parseEsignNotice({
    from: FROM,
    fromName: "Cooper Young (via Google Workspace eSignatures)",
    subject: 'eSignature request for "Spot Parking Contractor Agreement.docx - 4/21/26, 12:00 PM"',
    body: 'New eSignature request Cooper Young (cooper@spotparking.com) has requested your eSignature on a document "Please reach out to Cooper if you have any questions or concerns." Sign If you don\'t want to receive files from this person, block the sender from Drive',
  });
  assert.ok(notice);
  assert.equal(notice.state, "request");
  assert.equal(notice.needsYou, true);
  assert.equal(notice.note, "Please reach out to Cooper if you have any questions or concerns.");
  assert.equal(notice.summary, "Cooper Young asked you to sign.");
  assert.equal(notice.actionLabel, "Sign");
  assert.equal(notice.people[0]?.email, "cooper@spotparking.com");
});

test("the final signature is complete, and the PDF mail is the signed copy", () => {
  const done = parseEsignNotice({
    from: FROM,
    subject: 'eSignature request for "US Short Code Authorization Template.docx - 7/28/26, 3:32 PM"',
    body: `eSignature completed Ryan Hagerty (ryan@spotparking.com) has completed the eSignature request on this document Open ${FOOT}`,
  });
  assert.ok(done);
  assert.equal(done.state, "completed");
  assert.equal(done.statusLabel, "Complete");
  assert.match(done.summary, /This request is complete/);

  const added = parseEsignNotice({
    from: FROM,
    subject: 'eSigned Document Ready: "Board Consent (OCT 2026) - 11/10/26, 5:28 PM"',
    body: `eSignature completed A copy of the signed document is attached. It has been added to your Google Drive. ${FOOT}`,
  });
  assert.ok(added);
  assert.equal(added.state, "ready");
  assert.equal(added.statusLabel, "Signed copy");
  assert.equal(added.driveLine, "Google added the signed file to Drive.");
  assert.equal(esignListLine(added), "Signed copy is ready");

  const stored = parseEsignNotice({
    from: FROM,
    subject: 'eSigned Document Ready: "US Short Code Authorization - Manage My Visit (Twilio LOA) - 9/16/26, 7:22 PM"',
    body: "eSignature completed A copy of the signed document is attached. It is stored in your Google Drive.",
  });
  assert.equal(stored?.driveLine, "The signed file is in Drive.");
});

test("reject, cancel, and reminder each keep their own state", () => {
  const rejected = parseEsignNotice({
    from: FROM,
    subject: 'eSignature request for "Order Form.docx - 1/2/26, 9:00 AM"',
    body: "eSignature rejected Alex Kim (alex@example.com) has rejected the eSignature request on this document Open",
  });
  assert.equal(rejected?.state, "rejected");
  assert.equal(rejected?.statusLabel, "Rejected");
  assert.equal(rejected?.summary, "Alex Kim rejected this request.");
  assert.equal(esignListLine(rejected!), "Alex Kim rejected this");

  const declined = parseEsignNotice({
    from: FROM,
    subject: 'eSignature request for "Order Form.docx"',
    html: `<p>eSignature declined</p><div aria-label="Alex Kim (alex@example.com) declined the eSignature"></div><span>Alex Kim (alex@example.com) declined the eSignature request</span>`,
  });
  assert.equal(declined?.state, "rejected");
  assert.equal(declined?.people[0]?.role, "rejected");

  const canceled = parseEsignNotice({
    from: FROM,
    subject: 'eSignature request for "Order Form.docx"',
    body: "eSignature canceled You canceled the eSignature request on this document",
  });
  assert.equal(canceled?.state, "canceled");
  assert.equal(canceled?.summary, "You canceled this request.");

  const canceledBy = parseEsignNotice({
    from: FROM,
    subject: 'eSignature request for "Order Form.docx"',
    body: "eSignature request canceled Riley Chen canceled the eSignature request Open",
  });
  assert.equal(canceledBy?.state, "canceled");
  assert.equal(canceledBy?.summary, "Riley Chen canceled this request.");

  const reminder = parseEsignNotice({
    from: FROM,
    fromName: "Cooper Young (via Google Workspace eSignatures)",
    subject: 'eSignature request for "Order Form.docx"',
    body: "eSignature reminder Cooper Young (cooper@spotparking.com) has requested your eSignature on a document Open to sign",
  });
  assert.equal(reminder?.state, "reminder");
  assert.equal(reminder?.statusLabel, "Reminder");
  assert.equal(reminder?.needsYou, true);
  assert.equal(esignListLine(reminder!), "Needs your signature");
});

test("the list uses the document name and a short status", () => {
  const face = presentEsignList({
    subject: 'eSignature request for "Hyatt Place Order Form MSA.docx - 12/16/26, 12:37 PM"',
    preview: "96 New eSignature request You requested an eSignature on this document Open",
    localTitle: null,
  });
  assert.equal(face?.title, "Hyatt Place Order Form MSA.docx");
  assert.equal(face?.preview, "Waiting for signatures");
  assert.equal(face?.mark.label, "Waiting");
  const renamed = presentEsignList({
    subject: 'eSignature request for "Hyatt Place Order Form MSA.docx"',
    preview: "New eSignature request You requested an eSignature on this document",
    localTitle: "Hotel form",
  });
  assert.equal(renamed?.title, undefined);
  assert.equal(renamed?.preview, "Waiting for signatures");
});

test("a stored signature face wins over the last snippet", () => {
  const snippet = presentEsignList({
    subject: 'eSignature request for "Hyatt House Order Form MSA.docx - 12/16/26, 12:35 PM"',
    preview: "eSignature completed Cooper Young (cooper@spotparking.com) has completed the eSignature request on this document Open",
  });
  assert.equal(snippet?.mark.label, "1 of 1");
  const stored = presentEsignList({
    subject: 'eSignature request for "Hyatt House Order Form MSA.docx - 12/16/26, 12:35 PM"',
    preview: "eSignature completed Cooper Young (cooper@spotparking.com) has completed the eSignature request on this document Open",
    stored: { signed: 2, total: 2, kind: "complete", label: "2 of 2", title: "Hyatt House Order Form MSA.docx" },
  });
  assert.equal(stored?.mark.label, "2 of 2");
  assert.equal(stored?.mark.signed, 2);
  assert.equal(stored?.title, "Hyatt House Order Form MSA.docx");
});

test("later mail for the same file replaces the earlier cards and keeps both times", () => {
  const subject = 'eSignature request for "Hyatt House Order Form MSA.docx - 12/16/26, 12:35 PM"';
  const link = '<a href="https://drive.google.com/file/d/FILE1/view">Open</a>';
  const thread = [
    {
      id: "request",
      sentAt: "2026-12-16T19:35:00.000Z",
      from: FROM,
      body: "New eSignature request You requested an eSignature on this document",
      htmlBody: `<p>New eSignature request</p><span>You requested an eSignature on this document</span><div aria-label="Cooper Young (cooper@spotparking.com) signature pending"></div><div aria-label="jgatt@evolutionpgs.com signature pending"></div>${link}`,
    },
    {
      id: "jgatt",
      sentAt: "2026-12-16T20:25:00.000Z",
      from: FROM,
      body: "eSignature signed jgatt@evolutionpgs.com has completed the eSignature request on this document",
      htmlBody: `<p>eSignature signed</p><div aria-label="Cooper Young (cooper@spotparking.com) signature pending"></div><div aria-label="jgatt@evolutionpgs.com signed"></div>${link}`,
    },
    {
      id: "done",
      sentAt: "2026-12-16T20:42:00.000Z",
      from: FROM,
      body: "eSignature completed Cooper Young (cooper@spotparking.com) has completed the eSignature request on this document",
      htmlBody: `<p>eSignature completed</p><div aria-label="Cooper Young (cooper@spotparking.com) signed"></div><div aria-label="jgatt@evolutionpgs.com signed"></div>${link}`,
    },
  ];
  assert.equal(esignInThread(thread[0], thread, subject).hide, true);
  assert.equal(esignInThread(thread[1], thread, subject).hide, true);
  const view = esignInThread(thread[2], thread, subject);
  assert.equal(view.hide, false);
  assert.equal(view.notice?.state, "completed");
  assert.deepEqual(view.siblingIds, ["request", "jgatt"]);
  const cooper = view.notice?.people.find((person) => person.email === "cooper@spotparking.com");
  const jgatt = view.notice?.people.find((person) => person.email === "jgatt@evolutionpgs.com");
  assert.equal(cooper?.role, "signed");
  assert.equal(cooper?.requestedAt, "2026-12-16T19:35:00.000Z");
  assert.equal(cooper?.signedAt, "2026-12-16T20:42:00.000Z");
  assert.equal(jgatt?.role, "signed");
  assert.equal(jgatt?.requestedAt, "2026-12-16T19:35:00.000Z");
  assert.equal(jgatt?.signedAt, "2026-12-16T20:25:00.000Z");
  const mark = esignMark(esignThreadNotice(thread, subject)!);
  assert.deepEqual({ signed: mark.signed, total: mark.total, kind: mark.kind, label: mark.label }, {
    signed: 2,
    total: 2,
    kind: "complete",
    label: "2 of 2",
  });
  const mid = esignThreadNotice(thread.slice(0, 2), subject);
  assert.equal(esignMark(mid!).label, "1 of 2");

  const other = {
    id: "other",
    sentAt: "2026-12-16T21:00:00.000Z",
    from: FROM,
    body: "New eSignature request You requested an eSignature on this document",
    htmlBody: `<p>New eSignature request</p><div aria-label="Ada Lovelace (ada@example.com) signature pending"></div><a href="https://drive.google.com/file/d/FILE2/view">Open</a>`,
  };
  const separate = esignInThread(other, [...thread, other], subject);
  assert.equal(separate.hide, false);
  assert.equal(separate.notice?.people[0]?.email, "ada@example.com");
  assert.equal(separate.notice?.people[0]?.requestedAt, "2026-12-16T21:00:00.000Z");
});

test("ordinary mail is not an eSignature card", () => {
  assert.equal(parseEsignNotice({ from: "ada@example.com", subject: "Lunch", body: "Can you sign the card?" }), null);
  assert.equal(esignDocumentTitle("Invitation: Board prep"), null);
  assert.equal(esignDocumentTitle('eSignature request for "Notes.docx"'), "Notes.docx");
});
