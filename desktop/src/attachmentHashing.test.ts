import assert from "node:assert/strict";
import test from "node:test";
import { dedupeKey } from "./attachmentDedupe.ts";
import { ensureThreadHashes, resetAttachmentHashing } from "./attachmentHashing.ts";
import { getAttachmentHashes, mergeAttachmentHashes, resetAttachmentHashes, subscribeAttachmentHashes } from "./attachmentHashStore.ts";
import type { Attachment, Message } from "./types.ts";

function att(id: string, size: number, name = `${id}.pdf`): Attachment {
  return { id, filename: name, byteCount: size, kind: "file", gmailAttachmentID: `A-${id}`, partId: `p-${id}`, mimeType: "application/pdf" };
}
function mail(id: string, at: string, attachments: Attachment[]): Message {
  return { id: `l-${id}`, conversationID: "t", from: "a@x.com", sentAt: at, body: "", recipientEmails: [], attachments, gmailMessageID: `g-${id}` };
}

function fresh() {
  resetAttachmentHashes();
  resetAttachmentHashing();
}

test("the hash store only grows, and tells listeners only when something changed", () => {
  fresh();
  let calls = 0;
  const off = subscribeAttachmentHashes(() => (calls += 1));
  mergeAttachmentHashes({ "g|1": "aa" });
  mergeAttachmentHashes({ "g|1": "aa" });
  mergeAttachmentHashes({});
  mergeAttachmentHashes(null);
  assert.equal(calls, 1);
  mergeAttachmentHashes({ "g|2": "bb" });
  assert.deepEqual(getAttachmentHashes(), { "g|1": "aa", "g|2": "bb" });
  off();
  mergeAttachmentHashes({ "g|3": "cc" });
  assert.equal(calls, 2);
});

test("a thread with no same-size twins asks the main process for nothing", async () => {
  fresh();
  const calls: string[] = [];
  const api = {
    attachmentHashes: async () => (calls.push("read"), {}),
    hashAttachments: async () => (calls.push("hash"), {}),
  };
  await ensureThreadHashes([mail("1", "2026-11-30T16:00:00Z", [att("a", 10)]), mail("2", "2026-12-01T16:00:00Z", [att("b", 11)])], api);
  assert.deepEqual(calls, []);
});

test("saved hashes are read first and only the unknown candidates are hashed", async () => {
  fresh();
  const a = att("a", 10);
  const b = att("b", 10);
  const m1 = mail("1", "2026-11-30T16:00:00Z", [a]);
  const m2 = mail("2", "2026-12-01T16:00:00Z", [b]);
  const asked: string[][] = [];
  const api = {
    attachmentHashes: async () => ({ [dedupeKey(a, m1)!]: "aa" }),
    hashAttachments: async (items: { gmailMessageID: string; partKey?: string; gmailAttachmentID: string }[]) => {
      asked.push(items.map((i) => `${i.gmailMessageID}|${i.partKey}`));
      return Object.fromEntries(items.map((i) => [`${i.gmailMessageID}|${i.partKey}`, "aa"]));
    },
  };
  await ensureThreadHashes([m1, m2], api);
  assert.deepEqual(asked, [[dedupeKey(b, m2)!]]);
  assert.equal(getAttachmentHashes()[dedupeKey(a, m1)!], "aa");
  assert.equal(getAttachmentHashes()[dedupeKey(b, m2)!], "aa");
});

test("everything saved means no download at all", async () => {
  fresh();
  const a = att("a", 10);
  const b = att("b", 10);
  const m1 = mail("1", "2026-11-30T16:00:00Z", [a]);
  const m2 = mail("2", "2026-12-01T16:00:00Z", [b]);
  let hashed = 0;
  await ensureThreadHashes([m1, m2], {
    attachmentHashes: async () => ({ [dedupeKey(a, m1)!]: "aa", [dedupeKey(b, m2)!]: "bb" }),
    hashAttachments: async () => (hashed++, {}),
  });
  assert.equal(hashed, 0);
});

test("a part the main process skips is not asked again within five minutes", async () => {
  fresh();
  const m1 = mail("1", "2026-11-30T16:00:00Z", [att("a", 10)]);
  const m2 = mail("2", "2026-12-01T16:00:00Z", [att("b", 10)]);
  let asked = 0;
  const api = { attachmentHashes: async () => ({}), hashAttachments: async () => (asked++, {}) };
  let clock = 1_000_000;
  await ensureThreadHashes([m1, m2], api, undefined, () => clock);
  await ensureThreadHashes([m1, m2], api, undefined, () => clock + 60_000);
  assert.equal(asked, 1);
  await ensureThreadHashes([m1, m2], api, undefined, () => clock + 6 * 60_000);
  assert.equal(asked, 2);
});

test("a failing main process leaves every file visible and does not throw", async () => {
  fresh();
  const m1 = mail("1", "2026-11-30T16:00:00Z", [att("a", 10)]);
  const m2 = mail("2", "2026-12-01T16:00:00Z", [att("b", 10)]);
  await ensureThreadHashes([m1, m2], {
    attachmentHashes: async () => {
      throw new Error("db gone");
    },
    hashAttachments: async () => {
      throw new Error("offline");
    },
  });
  assert.deepEqual(getAttachmentHashes(), {});
  await ensureThreadHashes([m1, m2], undefined);
});

test("concurrent opens do not hash the same part twice", async () => {
  fresh();
  const m1 = mail("1", "2026-11-30T16:00:00Z", [att("a", 10)]);
  const m2 = mail("2", "2026-12-01T16:00:00Z", [att("b", 10)]);
  let asked = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const api = {
    attachmentHashes: async () => ({}),
    hashAttachments: async () => {
      asked += 1;
      await gate;
      return {};
    },
  };
  const first = ensureThreadHashes([m1, m2], api);
  const second = ensureThreadHashes([m1, m2], api);
  release();
  await Promise.all([first, second]);
  assert.equal(asked, 1);
});
