import assert from "node:assert/strict";
import test from "node:test";
import { fileSearchRequest, gmailFileSearchText, gmailSearchText, listUntilNew, olderQuery, searchCursorKey, searchQuery, type ThreadIdPage } from "./olderMail.js";

function pages(list: ThreadIdPage[]) {
  const seen: (string | undefined)[] = [];
  return {
    seen,
    list: async (token: string | undefined) => {
      seen.push(token);
      const index = token ? Number(token) : 0;
      const page = list[index];
      if (!page) throw new Error(`no page ${token ?? "0"}`);
      return page;
    },
  };
}

test("stops on the first page that has a thread we do not have", async () => {
  const source = pages([
    { ids: ["a", "b"], nextPageToken: "1" },
    { ids: ["b", "c"], nextPageToken: "2" },
    { ids: ["d"], nextPageToken: "3" },
  ]);
  const found = await listUntilNew(new Set(["a", "b"]), undefined, source.list);
  assert.deepEqual(found.ids, ["c"]);
  assert.equal(found.nextToken, "2");
  assert.equal(found.exhausted, false);
  assert.deepEqual(source.seen, [undefined, "1"]);
});

test("an empty next token means the mailbox is exhausted", async () => {
  const source = pages([{ ids: ["a"], nextPageToken: undefined }]);
  const found = await listUntilNew(new Set(["a"]), undefined, source.list);
  assert.deepEqual(found.ids, []);
  assert.equal(found.nextToken, "");
  assert.equal(found.exhausted, true);
});

test("known pages are skipped up to the cap, then the cursor moves past them", async () => {
  const source = pages([
    { ids: ["a"], nextPageToken: "1" },
    { ids: ["a"], nextPageToken: "2" },
    { ids: ["a"], nextPageToken: "3" },
    { ids: ["a"], nextPageToken: "4" },
    { ids: ["z"], nextPageToken: "5" },
  ]);
  const found = await listUntilNew(new Set(["a"]), undefined, source.list, 3);
  assert.deepEqual(found.ids, []);
  assert.equal(found.nextToken, "3");
  assert.equal(found.exhausted, false);
  assert.deepEqual(source.seen, [undefined, "1", "2"]);
});

test("mailbox, tab, and label lists map to a cursor key", () => {
  assert.deepEqual(olderQuery({ kind: "mailbox", mailbox: "inbox" }), {
    key: "box:inbox",
    labelIds: ["INBOX"],
    pageSize: 10,
  });
  assert.equal(olderQuery({ kind: "z8l" })?.key, "box:inbox");
  assert.deepEqual(olderQuery({ kind: "tab", tab: "promotions" })?.labelIds, ["INBOX", "CATEGORY_PROMOTIONS"]);
  assert.equal(olderQuery({ kind: "label", id: "Label_42" })?.key, "label:Label_42");
  assert.equal(olderQuery({ kind: "mailbox", mailbox: "archive" })?.query, "-in:inbox -in:sent -in:draft -in:spam -in:trash");
});

test("a search query is Gmail q, unchanged, with a stable cursor key", () => {
  const parsed = searchQuery({ query: "  filename:pdf before:2020/01/01  ", more: false });
  assert.equal(parsed?.spec.query, "filename:pdf before:2020/01/01");
  assert.equal(parsed?.spec.pageSize, 30);
  assert.equal(parsed?.more, false);
  assert.equal(parsed?.spec.key, searchCursorKey("filename:pdf before:2020/01/01"));
  assert.equal(searchQuery({ query: "Invoice" })?.spec.key, searchQuery({ query: "invoice" })?.spec.key);
  assert.equal(searchQuery({ query: "   " }), null);
  assert.equal(searchQuery({ query: "ok", more: "yes" }), null);
  assert.equal(searchQuery(null), null);
});

test("a search is sent to Gmail as typed", () => {
  assert.equal(gmailSearchText("Your order is arriving soon"), "Your order is arriving soon");
  assert.equal(gmailSearchText("  nike   order  "), "nike order");
  assert.equal(gmailSearchText("from:nike order"), "from:nike order");
  assert.equal(gmailSearchText('"holiday vacation"'), '"holiday vacation"');
  assert.equal(gmailSearchText("foo OR bar"), "foo OR bar");
});

test("local views and forged label ids are not a Gmail list", () => {
  assert.equal(olderQuery({ kind: "waiting" }), null);
  assert.equal(olderQuery({ kind: "label", id: "INBOX" }), null);
  assert.equal(olderQuery({ kind: "label", id: "Label_" }), null);
  assert.equal(olderQuery(null), null);
});

test("z8l's type: operator is sent to Gmail as the files it stands for", () => {
  assert.equal(gmailSearchText("type:pdf"), "filename:pdf");
  assert.equal(gmailSearchText("invoice type:pdf"), "invoice filename:pdf");
  assert.equal(gmailSearchText("TYPE:Image logo"), "filename:(jpg OR jpeg OR png OR heic OR gif) logo");
  assert.equal(gmailSearchText("budget type:sheet"), "budget (filename:(xls OR xlsx OR csv OR numbers) OR has:spreadsheet)");
  assert.equal(gmailSearchText("type:docs"), "(filename:(doc OR docx OR pages) OR has:document)");
  assert.equal(gmailSearchText("w-9 type:zzz"), "w-9");
  assert.equal(gmailSearchText("type:"), "");
  // Only a whole operator is rewritten.
  assert.equal(gmailSearchText("subtype:pdf"), "subtype:pdf");
  assert.equal(gmailSearchText("filename:lease from:maya"), "filename:lease from:maya");
});

test("a file search asks Gmail for mail with files on it", () => {
  assert.equal(gmailFileSearchText("lease.pdf"), "has:attachment lease.pdf");
  assert.equal(gmailFileSearchText("  invoice   type:pdf "), "has:attachment invoice filename:pdf");
  assert.equal(gmailFileSearchText("type:nonsense"), null);
  assert.equal(gmailFileSearchText("   "), null);
});

test("a file search request needs a query string of sane length", () => {
  assert.deepEqual(fileSearchRequest({ query: "  invoice " }), { query: "invoice" });
  assert.equal(fileSearchRequest({ query: "" }), null);
  assert.equal(fileSearchRequest({ query: 7 }), null);
  assert.equal(fileSearchRequest({ query: "x".repeat(501) }), null);
  assert.equal(fileSearchRequest(null), null);
  assert.equal(fileSearchRequest("invoice"), null);
});
