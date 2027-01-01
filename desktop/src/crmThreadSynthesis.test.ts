import assert from "node:assert/strict";
import test from "node:test";
import type { CrmEmail } from "./desktopApi.ts";
import { groupCrmEmailThreads } from "./hubspotThreads.ts";
import { quoteDuplicatesThread, synthesizeCrmThread } from "./crmThreadSynthesis.ts";

function email(patch: Partial<CrmEmail>): CrmEmail {
  return {
    source: "hubspot",
    id: "e1",
    subject: "Minnesota RFQ",
    text: "",
    html: "",
    direction: "inbound",
    from: "buyer@umn.edu",
    fromName: "Dana Whitfield",
    to: ["trystan@spotparking.com"],
    cc: [],
    timestamp: 1_700_000_000_000,
    redacted: false,
    attachmentCount: 0,
    ...patch,
  };
}

test("synthesizes Gmail-shaped messages with quote and signature peeled off", () => {
  const [thread] = groupCrmEmailThreads([
    email({
      id: "a",
      text: "Can you hold pricing through July?\n\nThanks,\nDana Whitfield\nProcurement, University of Minnesota\ndana@umn.edu",
      timestamp: 1_700_000_000_000,
    }),
    email({
      id: "b",
      direction: "outbound",
      from: "trystan@spotparking.com",
      fromName: "Trystan Henry",
      to: ["buyer@umn.edu"],
      timestamp: 1_700_003_600_000,
      text: [
        "Yes — pricing holds through July 13.",
        "",
        "Best,",
        "Trystan Henry",
        "Spot Parking",
        "trystan@spotparking.com",
        "",
        "On Tue, Dec 30, 2026 at 9:01 AM Dana Whitfield <buyer@umn.edu> wrote:",
        "> Can you hold pricing through July?",
        ">",
        "> Thanks,",
        "> Dana Whitfield",
      ].join("\n"),
    }),
  ]);
  const synthesized = synthesizeCrmThread(thread!);
  assert.equal(synthesized.length, 2);
  assert.match(synthesized[0]!.message.body, /Can you hold pricing/);
  assert.doesNotMatch(synthesized[0]!.message.body, /Procurement/);
  assert.match(synthesized[0]!.message.signatureBody ?? "", /Dana Whitfield/);
  assert.match(synthesized[1]!.message.body, /pricing holds through July 13/);
  assert.doesNotMatch(synthesized[1]!.message.body, /Can you hold pricing/);
  assert.match(synthesized[1]!.message.signatureBody ?? "", /Trystan Henry/);
  // The quote repeats the first message, which is already in the thread.
  assert.equal(synthesized[1]!.quoteDeduped, true);
  assert.equal(synthesized[1]!.message.quotedBody, undefined);
  assert.deepEqual(synthesized[1]!.message.toEmails, ["buyer@umn.edu"]);
});

test("a quote of mail outside the thread survives for the Quoted chip", () => {
  const [thread] = groupCrmEmailThreads([
    email({
      id: "a",
      text: [
        "Forwarding the committee's note below.",
        "",
        "On Mon, Dec 29, 2026 at 4:12 PM Committee <committee@umn.edu> wrote:",
        "> The evaluation committee requires references from three comparable",
        "> universities and a statement on abandoned implementations.",
      ].join("\n"),
    }),
  ]);
  const [only] = synthesizeCrmThread(thread!);
  assert.equal(only!.quoteDeduped, false);
  assert.match(only!.message.quotedBody ?? "", /evaluation committee/);
  assert.doesNotMatch(only!.message.body, /evaluation committee/);
});

test("quoteDuplicatesThread needs real overlap, not a repeated short line", () => {
  assert.equal(quoteDuplicatesThread("Thanks!", ["Thanks!"]), false);
  assert.equal(
    quoteDuplicatesThread(
      "The evaluation committee meets Thursday to review the revised quote and the phased install timeline.",
      ["The evaluation committee meets Thursday to review the revised quote and the phased install timeline."],
    ),
    true,
  );
  assert.equal(
    quoteDuplicatesThread(
      "A completely different message about signage, wayfinding, and permit renewals for the north lots.",
      ["The evaluation committee meets Thursday to review the revised quote."],
    ),
    false,
  );
});

test("redacted engagements synthesize to an empty body, not garbage", () => {
  const [thread] = groupCrmEmailThreads([email({ id: "r", redacted: true, text: "", html: "" })]);
  const [only] = synthesizeCrmThread(thread!);
  assert.equal(only!.message.body, "");
  assert.equal(only!.message.htmlBody, undefined);
});


test("synthesizes HubSpot attachments as Gmail-shaped tiles, signature images removed", () => {
  const [thread] = groupCrmEmailThreads([
    email({
      id: "att",
      text: "Quote attached.\n\nBest,\nTrystan Henry\nSpot Parking",
      attachmentCount: 2,
      attachments: [
        {
          id: "456149852900",
          filename: "Spot_Parking_Minnesota_PARCS_Official_Quote.pdf",
          byteCount: 547136,
          extension: "pdf",
          mimeType: "application/pdf",
          fileType: "DOCUMENT",
        },
        {
          id: "456149852901",
          filename: "spot-logo.png",
          byteCount: 18432,
          extension: "png",
          mimeType: "image/png",
          fileType: "IMG",
        },
      ],
    }),
  ]);
  const [only] = synthesizeCrmThread(thread!);
  assert.equal(only!.message.attachments.length, 1);
  assert.equal(only!.message.attachments[0]?.hubspotFileID, "456149852900");
  assert.equal(only!.message.attachments[0]?.kind, "file");
  assert.equal(thread!.attachmentCount, 1);
});
