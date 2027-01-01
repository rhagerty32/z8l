import assert from "node:assert/strict";
import test from "node:test";
import {
  addGoHighLevelNote,
  gohighlevelEmailHistory,
  addGoHighLevelTags,
  createGoHighLevelTask,
  enrollGoHighLevelWorkflow,
  listGoHighLevelWorkflows,
  logGoHighLevelEmail,
  lookupGoHighLevelContacts,
  searchGoHighLevelContacts,
  upsertGoHighLevelContact,
} from "./gohighlevelApi.js";

const creds = { token: "pit-test", locationId: "loc123" };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

test("search sends bearer + version headers and maps contacts", async () => {
  let url = "";
  let headers: Headers | undefined;
  let body = "";
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    url = String(input);
    headers = new Headers(init?.headers);
    body = String(init?.body ?? "");
    return jsonResponse({
      contacts: [
        { id: "c1", firstName: "Sam", lastName: "Lee", email: "sam@example.com", tags: ["vip"], companyName: "Acme" },
      ],
    });
  }) as typeof fetch;
  const contacts = await searchGoHighLevelContacts("sam@example.com", fetchImpl, creds);
  assert.equal(url, "https://services.leadconnectorhq.com/contacts/search");
  assert.equal(headers?.get("Authorization"), "Bearer pit-test");
  assert.equal(headers?.get("Version"), "2021-07-28");
  assert.match(body, /loc123/);
  assert.deepEqual(contacts, [
    { id: "c1", name: "Sam Lee", email: "sam@example.com", phone: "", companyName: "Acme", tags: ["vip"], assignedTo: "" },
  ]);
});

test("lookup prefers the exact email match", async () => {
  const fetchImpl = (async () =>
    jsonResponse({
      contacts: [
        { id: "c0", email: "other@example.com" },
        { id: "c1", email: "sam@example.com" },
      ],
    })) as typeof fetch;
  const contacts = await lookupGoHighLevelContacts(["Sam@Example.com"], fetchImpl, creds);
  assert.equal(contacts[0]?.id, "c1");
});

test("lookup ignores a fuzzy hit that is not the requested email", async () => {
  const fetchImpl = (async () =>
    jsonResponse({
      contacts: [{ id: "c0", email: "other@example.com" }],
    })) as typeof fetch;
  const contacts = await lookupGoHighLevelContacts(["sam@example.com"], fetchImpl, creds);
  assert.deepEqual(contacts, []);
});

test("upsert posts location, email, and tags", async () => {
  let body = "";
  const fetchImpl = (async (_input: string | URL, init?: RequestInit) => {
    body = String(init?.body ?? "");
    return jsonResponse({ contact: { id: "c9", email: "sam@example.com" }, new: true });
  }) as typeof fetch;
  const contact = await upsertGoHighLevelContact(
    { email: "Sam@Example.com", name: "Sam Lee", tags: ["z8l"] },
    fetchImpl,
    creds,
  );
  assert.equal(contact.id, "c9");
  const parsed = JSON.parse(body) as Record<string, unknown>;
  assert.equal(parsed.locationId, "loc123");
  assert.equal(parsed.email, "sam@example.com");
  assert.deepEqual(parsed.tags, ["z8l"]);
});

test("note, tags, task, and workflow enrollment hit contact endpoints", async () => {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    calls.push(String(input));
    return jsonResponse({ tags: ["vip"], task: { id: "t1", title: "Follow up" } });
  }) as typeof fetch;
  await addGoHighLevelNote("c1", "hello", fetchImpl, creds);
  assert.deepEqual(await addGoHighLevelTags("c1", ["vip", "vip", " "], fetchImpl, creds), ["vip"]);
  const task = await createGoHighLevelTask({ contactId: "c1", title: "Follow up" }, fetchImpl, creds);
  assert.equal(task.id, "t1");
  await enrollGoHighLevelWorkflow("c1", "w1", fetchImpl, creds);
  assert.deepEqual(calls, [
    "https://services.leadconnectorhq.com/contacts/c1/notes",
    "https://services.leadconnectorhq.com/contacts/c1/tags",
    "https://services.leadconnectorhq.com/contacts/c1/tasks",
    "https://services.leadconnectorhq.com/contacts/c1/workflow/w1",
  ]);
});

test("workflow list passes the location id", async () => {
  let url = "";
  const fetchImpl = (async (input: string | URL) => {
    url = String(input);
    return jsonResponse({ workflows: [{ id: "w1", name: "Welcome", status: "published" }] });
  }) as typeof fetch;
  assert.deepEqual(await listGoHighLevelWorkflows(fetchImpl, creds), [
    { id: "w1", name: "Welcome", status: "published" },
  ]);
  assert.match(url, /locationId=loc123/);
});

test("401 surfaces a token-rotation hint", async () => {
  const fetchImpl = (async () => jsonResponse({ message: "Invalid JWT" }, 401)) as typeof fetch;
  await assert.rejects(searchGoHighLevelContacts("sam", fetchImpl, creds), /Invalid JWT/);
});

test("email log notes each matched recipient and skips unmatched", async () => {
  const notes: string[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/contacts/search")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
      return jsonResponse(
        body.query === "sam@example.com" ? { contacts: [{ id: "c1", email: "sam@example.com" }] } : { contacts: [] },
      );
    }
    notes.push(url);
    return jsonResponse({});
  }) as typeof fetch;
  const logged = await logGoHighLevelEmail(
    { subject: "Hi", text: "Body", to: ["sam@example.com", "nobody@example.com"] },
    fetchImpl,
    creds,
  );
  assert.equal(logged, 1);
  assert.deepEqual(notes, ["https://services.leadconnectorhq.com/contacts/c1/notes"]);
});

test("gohighlevelEmailHistory walks contact, conversation, messages, full email", async () => {
  const urls: string[] = [];
  const versions: (string | null)[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    versions.push(new Headers(init?.headers).get("Version"));
    if (url.endsWith("/contacts/search")) {
      return jsonResponse({ contacts: [{ id: "c1", email: "sam@example.com" }] });
    }
    if (url.includes("/conversations/search")) {
      return jsonResponse({ conversations: [{ id: "conv1", contactId: "c1" }] });
    }
    if (url.includes("/conversations/conv1/messages")) {
      return jsonResponse({
        messages: {
          messages: [
            { id: "m1", emailMessageId: "em1", direction: "inbound", dateAdded: "2023-11-14T22:13:20.000Z" },
          ],
        },
      });
    }
    if (url.includes("/conversations/messages/email/em1")) {
      return jsonResponse({
        email: {
          id: "em1",
          subject: "Quote",
          body: "<p>Thanks for the quote</p>",
          direction: "inbound",
          from: "sam@example.com",
          to: ["ryan@spotparking.com"],
          dateAdded: "2023-11-14T22:13:20.000Z",
          attachments: [{}],
        },
      });
    }
    return jsonResponse({}, 404);
  }) as typeof fetch;
  const emails = await gohighlevelEmailHistory("sam@example.com", fetchImpl, creds);
  assert.equal(emails.length, 1);
  assert.equal(emails[0]?.source, "gohighlevel");
  assert.equal(emails[0]?.subject, "Quote");
  assert.equal(emails[0]?.direction, "inbound");
  assert.match(emails[0]?.text ?? "", /Thanks for the quote/);
  assert.equal(emails[0]?.attachmentCount, 1);
  // Full-email fetch pins Version v3; the rest keep the global version.
  assert.equal(versions[versions.length - 1], "v3");
  assert.ok(urls.some((url) => url.includes("type=TYPE_EMAIL")));
});

test("gohighlevelEmailHistory returns [] when no contact matches", async () => {
  const fetchImpl = (async () => jsonResponse({ contacts: [] })) as typeof fetch;
  assert.deepEqual(await gohighlevelEmailHistory("nobody@example.com", fetchImpl, creds), []);
});
