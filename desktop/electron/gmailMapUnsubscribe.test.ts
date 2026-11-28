import assert from "node:assert/strict";
import test from "node:test";
import { mapThreads } from "./gmailMap.js";

function thread(headers: { name: string; value: string }[]) {
  return {
    id: "t1",
    messages: [
      {
        id: "m1",
        threadId: "t1",
        labelIds: ["INBOX", "CATEGORY_PROMOTIONS"],
        snippet: "Big sale",
        internalDate: "1700000000000",
        payload: {
          mimeType: "text/plain",
          headers: [
            { name: "From", value: "Acme <news@acme.com>" },
            { name: "To", value: "me@example.com" },
            { name: "Subject", value: "Sale" },
            ...headers,
          ],
          body: { size: 2, data: "aGk" },
        },
      },
    ],
  };
}

test("list headers become message.unsubscribe in both metadata and full mapping", () => {
  const headers = [
    { name: "List-Unsubscribe", value: "<https://acme.com/u/1>, <mailto:u@acme.com?subject=unsub>" },
    { name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" },
  ];
  for (const partial of [true, false]) {
    const mapped = mapThreads([thread(headers)], "me@example.com", partial);
    const message = Object.values(mapped.messages)[0]![0]!;
    assert.deepEqual(message.unsubscribe, {
      oneClick: true,
      https: "https://acme.com/u/1",
      mailto: "mailto:u@acme.com?subject=unsub",
    });
  }
  const plain = Object.values(mapThreads([thread([])], "me@example.com", true).messages)[0]![0]!;
  assert.equal(plain.unsubscribe, undefined);
});
