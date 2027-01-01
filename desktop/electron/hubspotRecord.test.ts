import assert from "node:assert/strict";
import test from "node:test";
import { hubspotRecordDetailWithToken, selectActivities } from "./hubspotRecord.js";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("deal detail: properties, owner/stage labels, associations, activities", async () => {
  const fetchImpl = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/crm/v3/objects/deals/42?")) {
      return json({
        id: "42",
        properties: {
          dealname: "Minnesota PARCS",
          amount: "18400",
          dealstage: "negotiation",
          pipeline: "default",
          hs_deal_stage_probability: "0.7",
          closedate: "2027-01-30T00:00:00Z",
          hubspot_owner_id: "7",
          createdate: "2026-12-12T00:00:00Z",
        },
      });
    }
    if (url.includes("/crm/v3/owners/7")) {
      return json({ firstName: "Trystan", lastName: "Henry", email: "trystan@spotparking.com" });
    }
    if (url.includes("/crm/v3/pipelines/deals")) {
      return json({
        results: [
          { id: "default", label: "Sales Pipeline", stages: [{ id: "negotiation", label: "Negotiation" }] },
        ],
      });
    }
    if (url.includes("/associations/contacts")) return json({ results: [{ toObjectId: 11 }] });
    if (url.includes("/associations/companies")) return json({ results: [{ toObjectId: 12 }] });
    if (url.includes("/associations/tickets")) return json({ results: [] });
    if (url.includes("/associations/notes")) return json({ results: [{ toObjectId: 21 }] });
    if (url.includes("/associations/calls")) return json({ results: [{ toObjectId: 22 }] });
    if (url.includes("/associations/meetings")) return json({ results: [] });
    if (url.includes("/associations/tasks")) return json({ results: [] });
    if (url.includes("/objects/contacts/batch/read")) {
      return json({ results: [{ id: "11", properties: { firstname: "Jordan", lastname: "Lee", email: "jordan@northline.co", jobtitle: "Ops" } }] });
    }
    if (url.includes("/objects/companies/batch/read")) {
      return json({ results: [{ id: "12", properties: { name: "Northline", domain: "northline.co" } }] });
    }
    if (url.includes("/objects/notes/batch/read")) {
      return json({ results: [{ id: "21", properties: { hs_timestamp: "2026-12-30T00:00:00Z", hs_note_body: "<p>Budget <b>approved</b></p>" } }] });
    }
    if (url.includes("/objects/calls/batch/read")) {
      return json({
        results: [
          {
            id: "22",
            properties: {
              hs_timestamp: "2027-01-01T00:00:00Z",
              hs_call_body: "Quote by Friday",
              hs_call_direction: "OUTBOUND",
              hs_call_duration: "1440000",
              hs_call_status: "COMPLETED",
            },
          },
        ],
      });
    }
    throw new Error(`unexpected ${init?.method ?? "GET"} ${url}`);
  };

  const detail = await hubspotRecordDetailWithToken("deal", "42", "token", fetchImpl);
  assert.equal(detail.title, "Minnesota PARCS");
  assert.match(detail.subtitle, /Negotiation/);
  const props = Object.fromEntries(detail.properties.map((p) => [p.label, p.value]));
  assert.equal(props.Amount, "$18,400");
  assert.equal(props.Stage, "Negotiation");
  assert.equal(props.Pipeline, "Sales Pipeline");
  assert.equal(props["Close probability"], "70%");
  assert.equal(props.Owner, "Trystan Henry");
  assert.deepEqual(detail.associations.map((a) => `${a.kind}:${a.name}`), ["contact:Jordan Lee", "company:Northline"]);
  assert.deepEqual(detail.activities.map((a) => a.type), ["call", "note"]);
  assert.match(detail.activities[0].title, /24 min/);
  // Rich-text HTML becomes Markdown, formatting intact for the renderer.
  assert.equal(detail.activities[1].body, "Budget **approved**");
  assert.deepEqual(detail.warnings, []);
});

test("meeting timestamp is the actual start, not the sync date", async () => {
  const fetchImpl = async (input: string | URL) => {
    const url = String(input);
    if (url.includes("/crm/v3/objects/deals/42?")) {
      return json({ id: "42", properties: { dealname: "RevPass" } });
    }
    if (url.includes("/associations/meetings")) return json({ results: [{ toObjectId: 31 }, { toObjectId: 32 }] });
    if (url.includes("/objects/meetings/batch/read")) {
      return json({
        results: [
          {
            id: "31",
            properties: {
              // Logged/synced today, actually happening Jan 6.
              hs_timestamp: "2027-01-01T19:00:00Z",
              hs_meeting_title: "Spot Parking x RevPass | Weekly Checkin",
              hs_meeting_start_time: "2027-01-06T18:00:00Z",
              hs_meeting_end_time: "2027-01-06T18:45:00Z",
            },
          },
          {
            id: "32",
            properties: {
              // No start on file: the end is still the actual meeting time.
              hs_timestamp: "2027-01-01T19:00:00Z",
              hs_meeting_title: "Spot Parking x RevPass | Weekly Checkin",
              hs_meeting_end_time: "2027-01-13T18:45:00Z",
            },
          },
        ],
      });
    }
    return json({ results: [] });
  };
  const detail = await hubspotRecordDetailWithToken("deal", "42", "token", fetchImpl);
  const byId = Object.fromEntries(detail.activities.map((a) => [a.id, a.timestamp]));
  assert.equal(byId["31"], Date.parse("2027-01-06T18:00:00Z"));
  assert.equal(byId["32"], Date.parse("2027-01-13T18:45:00Z"));
});

test("selectActivities keeps soonest upcoming plus recent past under the cap", () => {
  const now = Date.parse("2027-01-01T21:00:00Z");
  const day = 86_400_000;
  const mk = (id: string, offsetDays: number) => ({
    id,
    type: "meeting" as const,
    timestamp: now + offsetDays * day,
    title: "Weekly",
    body: "",
  });
  const activities = [
    ...Array.from({ length: 40 }, (_, i) => mk(`future-${i + 1}`, (i + 1) * 7)),
    ...Array.from({ length: 40 }, (_, i) => mk(`past-${i + 1}`, -(i + 1) * 7)),
  ];
  const picked = selectActivities(activities, now);
  assert.equal(picked.length, 50);
  const ids = new Set(picked.map((a) => a.id));
  assert.ok(ids.has("future-1") && ids.has("future-20"), "soonest upcoming kept");
  assert.ok(!ids.has("future-21"), "far future does not crowd out history");
  assert.ok(ids.has("past-1") && ids.has("past-30"), "recent past kept");
  assert.ok(!ids.has("past-31"));
});

test("missing scopes degrade per section with warnings, record still loads", async () => {
  const fetchImpl = async (input: string | URL) => {
    const url = String(input);
    if (url.includes("/crm/v3/objects/contacts/9?")) {
      return json({ id: "9", properties: { firstname: "Maya", lastname: "Chen", email: "maya@northline.co", hubspot_owner_id: "7" } });
    }
    return json({ message: "missing scope" }, 403);
  };
  const detail = await hubspotRecordDetailWithToken("contact", "9", "token", fetchImpl);
  assert.equal(detail.title, "Maya Chen");
  assert.equal(detail.associations.length, 0);
  assert.equal(detail.activities.length, 0);
  assert.ok(detail.warnings.length >= 3);
  // Owner falls back to the raw id rather than disappearing.
  assert.equal(detail.properties.find((p) => p.label === "Owner")?.value, "7");
});

test("unnamed contact: no repeated email, domain-named company, no raw ids", async () => {
  const fetchImpl = async (input: string | URL) => {
    const url = String(input);
    if (url.includes("/crm/v3/objects/contacts/31?")) {
      return json({
        id: "31",
        properties: {
          email: "info@eastlanebay.com",
          lifecyclestage: "opportunity",
          hubspot_owner_id: "7",
          notes_last_contacted: "2027-01-01T00:00:00Z",
          createdate: "2026-12-31T00:00:00Z",
        },
      });
    }
    if (url.includes("/crm/v3/owners/7")) {
      return json({ firstName: "Michael", lastName: "Baggott" });
    }
    if (url.includes("/associations/companies")) return json({ results: [{ toObjectId: 384051122927 }] });
    if (url.includes("/associations/deals")) return json({ results: [{ toObjectId: 4163500784 }] });
    if (url.includes("/associations/tickets")) return json({ results: [] });
    if (url.includes("/objects/companies/batch/read")) {
      // No company name in HubSpot — only the domain.
      return json({ results: [{ id: "384051122927", properties: { domain: "eastlanebay.com" } }] });
    }
    if (url.includes("/objects/deals/batch/read")) {
      return json({
        results: [
          {
            id: "4163500784",
            properties: { dealname: "University of Minnesota Twin Cities", dealstage: "4163500784", amount: "1185531" },
          },
        ],
      });
    }
    return json({ results: [] });
  };
  const detail = await hubspotRecordDetailWithToken("contact", "31", "token", fetchImpl);
  assert.equal(detail.title, "info@eastlanebay.com");
  assert.equal(detail.subtitle, "");
  const labels = detail.properties.map((prop) => prop.label);
  assert.ok(!labels.includes("Email"), "email already in the title");
  assert.equal(detail.properties.find((prop) => prop.label === "Lifecycle stage")?.value, "Opportunity");
  assert.deepEqual(
    detail.associations.map((a) => `${a.kind}:${a.name}|${a.subtitle}`),
    ["company:eastlanebay.com|", "deal:University of Minnesota Twin Cities|$1,185,531"],
  );
});
