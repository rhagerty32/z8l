import assert from "node:assert/strict";
import test from "node:test";
import {
  enrichHubSpotAttachments,
  hubSpotAttachmentFromFile,
  hubSpotEmailFromProperties,
  hubspotAttachmentWithToken,
  parseHubSpotEmailHeaders,
  hubspotEmailHistoryWithToken,
  hubspotEmailThreadWithToken,
  hubspotRecordEmailsWithToken,
  hubspotSearchEmailsWithToken,
} from "./hubspotHistory.js";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

test("hubSpotEmailFromProperties maps a full engagement", () => {
  const mapped = hubSpotEmailFromProperties("e1", {
    hs_timestamp: "1700000000000",
    hs_email_direction: "INCOMING_EMAIL",
    hs_email_subject: "Pricing",
    hs_email_text: "Hello there",
    hs_email_html: "<p>Hello there</p>",
    hs_email_from_email: "maya@northline.co",
    hs_email_to_email: "ryan@spotparking.com, dean@spotparking.com",
    hs_email_cc_email: null,
    hs_attachment_ids: "11;22",
  });
  assert.equal(mapped.source, "hubspot");
  assert.equal(mapped.direction, "inbound");
  assert.equal(mapped.from, "maya@northline.co");
  assert.deepEqual(mapped.to, ["ryan@spotparking.com", "dean@spotparking.com"]);
  assert.equal(mapped.timestamp, 1700000000000);
  assert.equal(mapped.redacted, false);
  assert.equal(mapped.attachmentCount, 2);
});

test("hubSpotEmailFromProperties flags withheld bodies as redacted", () => {
  const mapped = hubSpotEmailFromProperties("e2", {
    hs_email_subject: "Secret",
    hs_email_text: null,
    hs_email_html: null,
  });
  assert.equal(mapped.redacted, true);
  assert.equal(mapped.text, "");
});

test("hubspotEmailHistoryWithToken resolves contact, associations, batch read", async () => {
  const urls: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("/contacts/search")) return jsonResponse({ results: [{ id: "c1" }] });
    if (url.includes("/associations/emails")) {
      return jsonResponse({ results: [{ toObjectId: 101 }, { toObjectId: 102 }] });
    }
    if (url.includes("/emails/batch/read")) {
      return jsonResponse({
        results: [
          { id: "101", properties: { hs_email_subject: "Older", hs_email_text: "a", hs_timestamp: "1000" } },
          { id: "102", properties: { hs_email_subject: "Newer", hs_email_text: "b", hs_timestamp: "2000" } },
        ],
      });
    }
    return jsonResponse({}, 404);
  }) as typeof fetch;
  const emails = await hubspotEmailHistoryWithToken("Maya@Northline.co", "pat-test", fetchImpl);
  assert.deepEqual(emails.map((item) => item.subject), ["Newer", "Older"]);
  assert.equal(urls.length, 3);
});

test("hubspotEmailHistoryWithToken returns [] when no contact matches", async () => {
  const fetchImpl = (async () => jsonResponse({ results: [] })) as typeof fetch;
  assert.deepEqual(await hubspotEmailHistoryWithToken("nobody@example.com", "pat-test", fetchImpl), []);
});

test("hubspotRecordEmailsWithToken reads deal-associated email", async () => {
  const urls: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("/objects/deals/3/associations/emails")) {
      return jsonResponse({ results: [{ toObjectId: 101 }] });
    }
    if (url.includes("/emails/batch/read")) {
      return jsonResponse({
        results: [{ id: "101", properties: { hs_email_subject: "Deal mail", hs_email_text: "x", hs_timestamp: "1000" } }],
      });
    }
    return jsonResponse({}, 404);
  }) as typeof fetch;
  const emails = await hubspotRecordEmailsWithToken("deal", "3", "pat-test", fetchImpl);
  assert.deepEqual(emails.map((item) => item.subject), ["Deal mail"]);
  assert.equal(urls.length, 2);
});

test("hubspotSearchEmailsWithToken searches engagements newest first", async () => {
  let body = "";
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    body = String(init?.body ?? "");
    assert.ok(String(input).includes("/objects/emails/search"));
    return jsonResponse({
      results: [
        { id: "1", properties: { hs_email_subject: "Pricing old", hs_email_text: "a", hs_timestamp: "1000" } },
        { id: "2", properties: { hs_email_subject: "Pricing new", hs_email_text: "b", hs_timestamp: "2000" } },
      ],
    });
  }) as typeof fetch;
  const emails = await hubspotSearchEmailsWithToken("pricing", "pat-test", fetchImpl);
  assert.deepEqual(emails.map((item) => item.id), ["2", "1"]);
  assert.equal(JSON.parse(body).query, "pricing");
  assert.deepEqual(await hubspotSearchEmailsWithToken("x", "pat-test", fetchImpl), []);
});

test("hubspotEmailThreadWithToken unions mail on associated records", async () => {
  const fetchImpl = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes("/objects/emails/101/associations/contacts")) {
      return jsonResponse({ results: [{ toObjectId: 7 }] });
    }
    if (url.includes("/objects/emails/101/associations/")) {
      return jsonResponse({ results: [] });
    }
    if (url.includes("/objects/contacts/7/associations/emails")) {
      return jsonResponse({ results: [{ toObjectId: 101 }, { toObjectId: 102 }] });
    }
    if (url.includes("/emails/batch/read")) {
      return jsonResponse({
        results: [
          { id: "101", properties: { hs_email_subject: "First", hs_email_text: "a", hs_timestamp: "1000" } },
          { id: "102", properties: { hs_email_subject: "Reply", hs_email_text: "b", hs_timestamp: "2000" } },
        ],
      });
    }
    return jsonResponse({}, 404);
  }) as typeof fetch;
  const emails = await hubspotEmailThreadWithToken("101", "pat-test", fetchImpl);
  assert.deepEqual(emails.map((item) => item.subject), ["Reply", "First"]);
});

test("parseHubSpotEmailHeaders reads threading ids from the JSON shape", () => {
  const headers = parseHubSpotEmailHeaders(
    JSON.stringify({
      from: { email: "maya@northline.co", firstName: "Maya", lastName: "Chen" },
      to: [{ email: "ryan@spotparking.com" }],
      cc: [],
      "message-id": "<m2@northline.co>",
      "in-reply-to": "<m1@spotparking.com>",
      references: "<m0@spotparking.com> <m1@spotparking.com>",
    }),
  );
  assert.equal(headers.from?.email, "maya@northline.co");
  assert.equal(headers.messageId, "<m2@northline.co>");
  assert.equal(headers.inReplyTo, "<m1@spotparking.com>");
  assert.deepEqual(headers.references, ["<m0@spotparking.com>", "<m1@spotparking.com>"]);
});

test("parseHubSpotEmailHeaders reads a raw RFC header block", () => {
  const headers = parseHubSpotEmailHeaders(
    [
      "From: Maya Chen <maya@northline.co>",
      "Message-ID: <m2@northline.co>",
      "In-Reply-To: <m1@spotparking.com>",
      "References: <m0@spotparking.com>",
      " <m1@spotparking.com>",
    ].join("\r\n"),
  );
  assert.equal(headers.from?.email, "maya@northline.co");
  assert.equal(headers.messageId, "<m2@northline.co>");
  assert.deepEqual(headers.references, ["<m0@spotparking.com>", "<m1@spotparking.com>"]);
  assert.deepEqual(parseHubSpotEmailHeaders("not headers"), {
    messageId: "",
    inReplyTo: "",
    references: [],
  });
});

test("hubSpotEmailFromProperties surfaces name and threading ids", () => {
  const mapped = hubSpotEmailFromProperties("e9", {
    hs_email_subject: "Re: Pricing",
    hs_email_text: "body",
    hs_email_message_id: "<m9@mail>",
    hs_email_headers: JSON.stringify({
      from: { email: "maya@northline.co", firstName: "Maya", lastName: "Chen" },
      "in-reply-to": "<m8@mail>",
    }),
  });
  assert.equal(mapped.fromName, "Maya Chen");
  assert.equal(mapped.messageId, "<m9@mail>");
  assert.equal(mapped.inReplyTo, "<m8@mail>");
});

test("hubSpotEmailFromProperties maps thread id and EMAIL direction", () => {
  // Live-verified shapes: hs_email_direction is EMAIL (not OUTGOING_EMAIL)
  // for CRM/BCC-logged outbound, and hs_email_thread_id carries the
  // conversation grouping.
  const outbound = hubSpotEmailFromProperties("e10", {
    hs_email_subject: "Re: RFQ",
    hs_email_text: "body",
    hs_email_direction: "EMAIL",
    hs_email_thread_id: "33397cabb9301f8493ed9032f1c1dc8c",
    hs_in_reply_to_engagement_id: "442680790714",
  });
  assert.equal(outbound.direction, "outbound");
  assert.equal(outbound.threadId, "33397cabb9301f8493ed9032f1c1dc8c");
  assert.equal(outbound.inReplyToEngagementId, "442680790714");
  const inbound = hubSpotEmailFromProperties("e11", {
    hs_email_text: "body",
    hs_email_direction: "INCOMING_EMAIL",
  });
  assert.equal(inbound.direction, "inbound");
  assert.equal(inbound.threadId, undefined);
});


test("hubSpotAttachmentFromFile appends extension and maps mime", () => {
  const mapped = hubSpotAttachmentFromFile(
    {
      id: 456149852900,
      name: "Spot_Parking_Minnesota_PARCS_Official_Quote",
      path: "/Spot_Parking_Minnesota_PARCS_Official_Quote.pdf",
      size: 547136,
      type: "DOCUMENT",
      extension: "pdf",
    },
    "456149852900",
  );
  assert.equal(mapped.filename, "Spot_Parking_Minnesota_PARCS_Official_Quote.pdf");
  assert.equal(mapped.byteCount, 547136);
  assert.equal(mapped.mimeType, "application/pdf");
  const sheet = hubSpotAttachmentFromFile(
    { id: "7", name: "PARCS Pricing Document.xlsx", size: 233406, type: "DOCUMENT", extension: "xlsx" },
    "7",
  );
  assert.equal(sheet.filename, "PARCS Pricing Document.xlsx");
  assert.match(sheet.mimeType ?? "", /spreadsheetml/);
});

test("enrichHubSpotAttachments fills metadata and degrades on missing Files scope", async () => {
  const email = hubSpotEmailFromProperties("e-att", {
    hs_email_subject: "RFQ",
    hs_email_text: "attached",
    hs_attachment_ids: "810001;810002",
  });
  const fetchImpl = (async (input: string | URL) => {
    const url = String(input);
    if (url.endsWith("/files/v3/files/810001")) {
      return jsonResponse({
        id: "810001",
        name: "Quote",
        size: 7244,
        type: "DOCUMENT",
        extension: "pdf",
      });
    }
    return jsonResponse({ message: "missing scope" }, 403);
  }) as typeof fetch;
  const [enriched] = await enrichHubSpotAttachments([email], "pat-test", fetchImpl);
  assert.equal(enriched!.attachments?.[0]?.filename, "Quote.pdf");
  assert.equal(enriched!.attachments?.[1]?.filename, "HubSpot attachment");
  assert.match(enriched!.attachments?.[1]?.unavailableReason ?? "", /files\.read/);
  assert.match(enriched!.attachments?.[1]?.unavailableReason ?? "", /files\.ui_hidden\.read/);
});

test("hubspotAttachmentWithToken downloads through a fresh signed URL", async () => {
  const seen: string[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push(url);
    if (url.includes("/signed-url")) {
      assert.match(String((init?.headers as Headers).get("Authorization")), /^Bearer /);
      return jsonResponse({
        url: "https://files.example.test/signed?sig=secret",
        name: "Quote",
        extension: "pdf",
        size: 4,
        type: "DOCUMENT",
      });
    }
    assert.equal(url, "https://files.example.test/signed?sig=secret");
    assert.equal(init?.headers, undefined);
    return new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 });
  }) as typeof fetch;
  const result = await hubspotAttachmentWithToken("810003", "pat-test", fetchImpl);
  assert.equal(result.error, undefined);
  assert.equal(result.mimeType, "application/pdf");
  assert.equal(result.byteCount, 4);
  assert.match(result.dataURL, /^data:application\/pdf;base64,/);
  assert.ok(result.sha256);
  assert.equal(seen.length, 2);
});

test("hubspotAttachmentWithToken names Files scopes on 403 and caps size", async () => {
  const forbidden = (async () => jsonResponse({ message: "no" }, 403)) as typeof fetch;
  const denied = await hubspotAttachmentWithToken("810004", "pat-test", forbidden);
  assert.match(denied.error ?? "", /files\.ui_hidden\.read/);
  const huge = (async () =>
    jsonResponse({
      url: "https://files.example.test/big",
      name: "Big",
      extension: "pdf",
      size: 26_000_000,
      type: "DOCUMENT",
    })) as typeof fetch;
  const capped = await hubspotAttachmentWithToken("810005", "pat-test", huge);
  assert.match(capped.error ?? "", /25 MB/);
  assert.match(capped.error ?? "", /HubSpot/);
});
