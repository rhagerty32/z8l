import assert from "node:assert/strict";
import test from "node:test";
import type { GmailThread } from "./gmailApi.js";
import { mapThreads } from "./gmailMap.js";

const ME = "me@company.com";
const HUBSPOT = "xxxxxxxx@bcc.hubspot.com";

function msg(id: string, headers: Record<string, string>, labels = ["SENT"]) {
  return {
    id,
    threadId: "t1",
    internalDate: "1",
    labelIds: labels,
    snippet: "hi",
    payload: {
      mimeType: "text/plain",
      headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
      body: { data: Buffer.from("hello").toString("base64url") },
    },
  };
}

test("gmailMap: HubSpot logging BCC is not a thread participant", () => {
  const out = mapThreads(
    [
      {
        id: "t1",
        messages: [
          msg(
            "m1",
            {
              From: ME,
              To: "client@acme.com",
              Cc: "partner@acme.com",
              Bcc: HUBSPOT,
              Subject: "Hello",
            },
            ["SENT", "INBOX"],
          ),
        ],
      },
    ] as unknown as GmailThread[],
    ME,
    false,
  );
  const conversation = out.conversations[0]!;
  const message = out.messages[conversation.id]![0]!;
  assert.ok(!conversation.participantEmails.includes(HUBSPOT));
  assert.deepEqual(message.toEmails, ["client@acme.com"]);
  assert.deepEqual(message.ccEmails, ["partner@acme.com"]);
  assert.deepEqual(message.bccEmails, [HUBSPOT]);
});