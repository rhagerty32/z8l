import assert from "node:assert/strict";
import test from "node:test";
import type { GmailThread } from "./gmailApi.js";
import { mapThreads } from "./gmailMap.js";
import { cutAtQuote, healContactSignatures, nameFitsEmail } from "./contactSignature.js";
import { applyingProfile, dedupeAddressParts, parseProfile } from "./personProfile.js";
import type { MailCache } from "./types.js";

// Fictional people and companies only.
const ME = "casey@lumen.example";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

function sig(name: string, title: string, phone: string, site: string, addr: string): string {
  return `<div class="gmail_signature"><div dir="ltr"><div>${name}</div><div>${title}</div><div>Phone: ${phone}</div><div><a href="${site}">${site}</a></div><div>${addr}</div></div></div>`;
}

function quote(who: string, body: string, signature: string): string {
  return (
    `<div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On Fri, Dec 4, 2026 at 9:12 AM ${who} wrote:<br></div>` +
    `<blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px #ccc solid;padding-left:1ex"><div dir="ltr">${body}</div><br>${signature}</blockquote></div>`
  );
}

const CASEY_SIG = sig("Casey Lin", "Operations Lead", "(212) 555-0142", "https://www.harborline.example", "88 Pier Ave. Bay City, FL 33701");
const JORDAN_SIG = sig("Jordan Park", "Project Manager", "(509) 555-0177", "https://www.brightpath.example", "12 Harbor Blvd. Bay City, FL 33706");
const MORGAN_SIG = sig("Morgan Reyes", "Account Executive", "(415) 555-0110", "https://www.crestview.example", "88 Pier Ave. Bay City, FL 33701");

function htmlMessage(id: string, ts: number, from: string, to: string, html: string, labels = ["INBOX"]) {
  return {
    id,
    threadId: "t1",
    internalDate: String(ts),
    labelIds: labels,
    payload: {
      mimeType: "text/html",
      headers: [
        { name: "From", value: from },
        { name: "To", value: to },
        { name: "Subject", value: "Evidence deck" },
      ],
      body: { data: b64(html) },
    },
  };
}

function map(messages: ReturnType<typeof htmlMessage>[]) {
  return mapThreads([{ id: "t1", messages }] as unknown as GmailThread[], ME, false);
}

const personOf = (out: ReturnType<typeof map>, email: string) => out.people.find((p) => p.email === email)!;

test("a quoted signature from the account owner does not rename the sender or lend them details", () => {
  // Jordan replies with no signature of their own and no display name in From. The quoted history is Casey's.
  const html =
    `<div dir="ltr">Hi all, attached is the deck.<br><br>Jordan</div><br>` +
    quote("Casey Lin &lt;casey@lumen.example&gt;", "Can you send the deck?", CASEY_SIG);
  const out = map([htmlMessage("m1", 1, "jordan@brightpath.example", `Casey Lin <${ME}>`, html)]);
  const jordan = personOf(out, "jordan@brightpath.example");
  assert.equal(jordan.name, "jordan");
  assert.equal(jordan.title, undefined);
  assert.equal(jordan.phone, undefined);
  assert.equal(jordan.website, undefined);
  assert.equal(jordan.address, undefined);
  assert.equal(Object.values(out.messages)[0]![0]!.signatureBody, undefined);
});

test("the sender's own signature is kept and quoted signatures from other companies are dropped", () => {
  const html =
    `<div dir="ltr">Here you go.</div><br>` +
    JORDAN_SIG +
    quote("Casey Lin &lt;casey@lumen.example&gt;", "Thanks", CASEY_SIG) +
    quote("Morgan Reyes &lt;morgan@crestview.example&gt;", "Adding Morgan", MORGAN_SIG);
  const out = map([htmlMessage("m1", 1, "Jordan Park <jordan@brightpath.example>", `Casey Lin <${ME}>`, html)]);
  const jordan = personOf(out, "jordan@brightpath.example");
  assert.equal(jordan.name, "Jordan Park");
  assert.equal(jordan.phone, "(509) 555-0177");
  assert.equal(jordan.website, "https://www.brightpath.example");
  assert.equal(jordan.address, "12 Harbor Blvd. Bay City, FL 33706");
  assert.notEqual(jordan.company, "Casey Lin");
  const stored = Object.values(out.messages)[0]![0]!.signatureBody ?? "";
  assert.ok(stored.includes("Jordan Park"));
  assert.ok(!stored.includes("Casey Lin"));
  assert.ok(!stored.includes("harborline"));
});

test("a multi-person thread keeps each sender's own signature on their own contact", () => {
  const out = map([
    htmlMessage("m1", 1, `Casey Lin <${ME}>`, "jordan@brightpath.example", `<div dir="ltr">Kickoff notes.</div><br>${CASEY_SIG}`, ["SENT"]),
    htmlMessage(
      "m2",
      2,
      "jordan@brightpath.example",
      `${ME}, morgan@crestview.example`,
      `<div dir="ltr">Got it, Jordan</div><br>${JORDAN_SIG}` + quote(`Casey Lin &lt;${ME}&gt;`, "Kickoff notes.", CASEY_SIG),
    ),
    htmlMessage(
      "m3",
      3,
      "Morgan Reyes <morgan@crestview.example>",
      `jordan@brightpath.example, ${ME}`,
      `<div dir="ltr">Thanks both.</div><br>${MORGAN_SIG}` +
        quote("jordan@brightpath.example", "Got it", JORDAN_SIG) +
        quote(`Casey Lin &lt;${ME}&gt;`, "Kickoff notes.", CASEY_SIG),
    ),
  ]);
  const jordan = personOf(out, "jordan@brightpath.example");
  const morgan = personOf(out, "morgan@crestview.example");
  assert.equal(jordan.website, "https://www.brightpath.example");
  assert.equal(jordan.address, "12 Harbor Blvd. Bay City, FL 33706");
  assert.equal(morgan.name, "Morgan Reyes");
  assert.equal(morgan.website, "https://www.crestview.example");
  assert.equal(morgan.phone, "(415) 555-0110");
});

test("the same address repeated across quoted signatures is listed once", () => {
  assert.deepEqual(
    dedupeAddressParts(["88 Pier Ave. Bay City, FL 33701", "88 Pier Ave. Bay City, FL 33701", "Bay City, FL 33701"]),
    ["88 Pier Ave. Bay City, FL 33701"],
  );
  // Distinct lines of one address stay.
  assert.deepEqual(dedupeAddressParts(["12 Harbor Blvd.", "Bay City, FL 33706"]), ["12 Harbor Blvd.", "Bay City, FL 33706"]);
  const profile = parseProfile(
    "Jordan Park\n12 Harbor Blvd. Bay City, FL 33706\n12 Harbor Blvd. Bay City, FL 33706\n12 Harbor Blvd. Bay City, FL 33706",
    "Jordan Park",
    "jordan@brightpath.example",
  );
  assert.equal(profile.address, "12 Harbor Blvd. Bay City, FL 33706");
});

test("cutAtQuote drops quoted history that older builds copied into a signature", () => {
  const text = "Jordan Park\nProject Manager\n\nOn Fri, Dec 4, 2026 at 9:12 AM Casey Lin <casey@lumen.example> wrote:\nCasey Lin";
  assert.equal(cutAtQuote(text), "Jordan Park\nProject Manager");
});

test("nameFitsEmail matches names built from the address", () => {
  assert.equal(nameFitsEmail("Jordan Park", "jordan@brightpath.example"), true);
  assert.equal(nameFitsEmail("Jordan Park", "jpark@brightpath.example"), true);
  assert.equal(nameFitsEmail("Casey Lin", "jordan@brightpath.example"), false);
});

/** A cache as an older build left it: Jordan's message stored Casey's quoted signature, and Jordan is named Casey. */
function contaminatedCache(): MailCache {
  const raw =
    `<div dir="ltr">Hi all, attached is the deck.<br><br>Jordan</div><br>` +
    quote("Casey Lin &lt;casey@lumen.example&gt;", "Can you send the deck?", CASEY_SIG) +
    quote("Casey Lin &lt;casey@lumen.example&gt;", "Ping", CASEY_SIG);
  const contaminated =
    "Casey Lin\nOperations Lead\nPhone: (212) 555-0142\nhttps://www.harborline.example\n88 Pier Ave. Bay City, FL 33701\n\n" +
    "On Fri, Dec 4, 2026 at 9:12 AM Casey Lin <casey@lumen.example> wrote:\n\nPing\n\n" +
    "Casey Lin\nOperations Lead\nPhone: (212) 555-0142\nhttps://www.harborline.example\n88 Pier Ave. Bay City, FL 33701";
  return {
    account: { email: ME, displayName: "Casey Lin", color: "green" },
    people: {
      "jordan@brightpath.example": {
        name: "Casey Lin",
        email: "jordan@brightpath.example",
        initials: "CL",
        color: "blue",
        nameSource: "header",
        seenNames: ["Jordan Park"],
        title: "Operations Lead",
        phone: "(212) 555-0142",
        website: "https://www.harborline.example",
        address: "88 Pier Ave. Bay City, FL 33701, 88 Pier Ave. Bay City, FL 33701",
        signatureText: contaminated,
      },
      [ME]: { name: "Casey Lin", email: ME, initials: "CL", color: "green", nameSource: "contact" },
    },
    conversations: [],
    messages: {
      c1: [
        {
          id: "m1",
          conversationID: "c1",
          from: "jordan@brightpath.example",
          sentAt: "2026-12-04T16:00:00Z",
          body: "Hi all, attached is the deck.\n\nJordan",
          recipientEmails: [ME],
          attachments: [],
          rawHtmlBody: raw,
          signatureBody: contaminated,
        },
      ],
    },
    gmailLabels: [],
    historyID: "",
    pageCursors: {},
    lastSyncedAt: null,
  } as unknown as MailCache;
}

test("an existing local cache heals: Jordan gets their own From name back and loses Casey's details", () => {
  const { cache, changed } = healContactSignatures(contaminatedCache());
  assert.equal(changed, true);
  const jordan = cache.people["jordan@brightpath.example"]!;
  assert.equal(jordan.name, "Jordan Park");
  assert.equal(jordan.initials, "JP");
  assert.equal(jordan.title, undefined);
  assert.equal(jordan.phone, undefined);
  assert.equal(jordan.website, undefined);
  assert.equal(jordan.address, undefined);
  assert.equal(jordan.signatureText, undefined);
  assert.equal(cache.messages.c1![0]!.signatureBody, undefined);
  // The owner is untouched.
  assert.equal(cache.people[ME]!.name, "Casey Lin");
  // Idempotent.
  assert.equal(healContactSignatures(cache).changed, false);
});

test("healing keeps a signature-derived name that belongs to the sender", () => {
  const cache = contaminatedCache();
  const own = `<div dir="ltr">Here you go.</div><br>${JORDAN_SIG}`;
  cache.messages.c1![0]!.rawHtmlBody = own;
  cache.people["jordan@brightpath.example"] = {
    name: "Jordan Park",
    email: "jordan@brightpath.example",
    initials: "JP",
    color: "blue",
    nameSource: "signature",
  };
  const { cache: healed } = healContactSignatures(cache);
  const jordan = healed.people["jordan@brightpath.example"]!;
  assert.equal(jordan.name, "Jordan Park");
  assert.equal(jordan.website, "https://www.brightpath.example");
});

test("healing leaves manual renames and contacts with no full cached message alone", () => {
  const cache = contaminatedCache();
  cache.people["jordan@brightpath.example"]!.nameLocked = true;
  cache.people["morgan@crestview.example"] = {
    name: "Casey Lin",
    email: "morgan@crestview.example",
    initials: "CL",
    color: "red",
    website: "https://www.harborline.example",
  };
  const { cache: healed } = healContactSignatures(cache);
  assert.equal(healed.people["jordan@brightpath.example"]!.name, "Casey Lin");
  assert.equal(healed.people["morgan@crestview.example"]!.website, "https://www.harborline.example");
});

test("a signature name never replaces the sender's own From name, even a short one", () => {
  const caseySignature = "Casey Lin\nOperations Lead\nPhone: (212) 555-0142";
  const jordan = {
    name: "Jordan",
    email: "jordan@brightpath.example",
    initials: "J",
    color: "blue" as const,
    nameSource: "header" as const,
  };
  const next = applyingProfile(jordan, parseProfile(caseySignature, jordan.name, jordan.email), caseySignature);
  assert.equal(next.name, "Jordan");
  // Details still come from the signature text it was given.
  assert.equal(next.phone, "(212) 555-0142");
});

test("a signature name still fills in a contact that only has its address local part", () => {
  const own = "Jordan Park\nProject Manager";
  const jordan = { name: "jordan", email: "jordan@brightpath.example", initials: "J", color: "blue" as const, nameSource: "local" as const };
  assert.equal(applyingProfile(jordan, parseProfile(own, jordan.name, jordan.email), own).name, "Jordan Park");
});

test("the account owner is never renamed from a signature", () => {
  const other = "Jordan Park\nProject Manager";
  const me = { name: "casey", email: ME, initials: "C", color: "green" as const, nameSource: "local" as const };
  assert.equal(applyingProfile(me, parseProfile(other, me.name, ME), other, { isSelf: true }).name, "casey");
});

test("a sign-off with the sender's name is not read as a company or title", () => {
  for (const closing of ["Thanks,Jordan", "Thanks, Jordan", "Best - Jordan", "Thanks & Regards", "Thank you!"]) {
    const profile = parseProfile(`Project Manager\n${closing}\nPhone: (212) 555-0142`, "", "jordan@brightpath.example");
    assert.equal(profile.company, "", closing);
    assert.equal(profile.title, "Project Manager", closing);
    assert.equal(profile.inferredName, "", closing);
  }
});

test("a real company after a sign-off is still read", () => {
  const profile = parseProfile("Jordan Park\nProject Manager\nBrightpath Studio\nThanks,\nJordan", "", "jordan@brightpath.example");
  assert.equal(profile.company, "Brightpath Studio");
  assert.equal(profile.inferredName, "Jordan Park");
});
