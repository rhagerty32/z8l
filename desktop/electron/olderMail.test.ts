import assert from "node:assert/strict";
import test from "node:test";
import { admitToPrefixes, contiguousPrefix, extendPrefix, fileSearchRequest, firstListQuery, forwardFill, gmailFileSearchText, gmailListWithTrash, gmailQueryIncludesSpam, gmailSearchRequest, gmailSearchText, listFillProgress, listUntilNew, olderPrefetchRoom, olderQuery, readyPrefixLength, searchCursorKey, searchQuery, FIRST_LIST_ROWS, OLDER_PREFETCH_THREADS, type ThreadIdPage } from "./olderMail.js";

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

test("keeps reading until a full chunk of new threads is collected", async () => {
  const source = pages([
    { ids: ["a", "b"], nextPageToken: "1" },
    { ids: ["b", "c", "d"], nextPageToken: "2" },
    { ids: ["e", "f", "g"], nextPageToken: "3" },
  ]);
  const found = await listUntilNew(new Set(["a"]), undefined, source.list, 4, 4);
  assert.deepEqual(found.ids, ["b", "c", "d", "e", "f", "g"]);
  assert.equal(found.nextToken, "3");
  assert.equal(found.exhausted, false);
  assert.deepEqual(source.seen, [undefined, "1", "2"]);
});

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
    pageSize: 50,
  });
  assert.equal(olderQuery({ kind: "z8l" })?.key, "box:inbox");
  assert.deepEqual(olderQuery({ kind: "tab", tab: "promotions" })?.labelIds, ["INBOX", "CATEGORY_PROMOTIONS"]);
  assert.deepEqual(olderQuery({ kind: "tab", tab: "primary", foldTabs: ["updates", "INBOX"] }), {
    key: "box:inbox",
    labelIds: ["INBOX"],
    pageSize: 50,
  });
  // Primary is inbox minus the other categories, not CATEGORY_PERSONAL membership.
  assert.equal(olderQuery({ kind: "tab", tab: "primary" })?.labelIds, undefined);
  assert.equal(
    olderQuery({ kind: "tab", tab: "primary" })?.query,
    "in:inbox -category:social -category:promotions -category:updates -category:forums",
  );
  assert.equal(olderQuery({ kind: "label", id: "Label_42" })?.key, "label:Label_42");
  assert.equal(olderQuery({ kind: "mailbox", mailbox: "archive" })?.query, "-in:inbox -in:sent -in:draft -in:spam -in:trash");
  assert.deepEqual(olderQuery({ kind: "mailbox", mailbox: "sent" }), {
    key: "box:sent",
    query: "in:sent",
    pageSize: 50,
    useMessages: true,
  });
  assert.deepEqual(olderQuery({ kind: "unread" }), {
    key: "q:unread",
    query: "is:unread -in:spam -in:trash",
    pageSize: 50,
  });
  assert.deepEqual(olderQuery({ kind: "all" }), {
    key: "q:all",
    query: "{in:inbox in:sent in:drafts} -in:spam -in:trash",
    pageSize: 50,
  });
});

test("a prefix stops at the first page that is not fully downloaded", async () => {
  const source = pages([
    { ids: ["a", "b"], nextPageToken: "1" },
    { ids: ["c", "d"], nextPageToken: "2" },
    { ids: ["e", "f"], nextPageToken: "3" },
  ]);
  const found = await contiguousPrefix(new Set(["a", "b", "c", "d"]), source.list);
  assert.deepEqual(found.ids, ["a", "b", "c", "d"]);
  assert.equal(found.nextToken, "2");
  assert.equal(found.exhausted, false);
  assert.deepEqual(source.seen, [undefined, "1", "2"]);
});

test("a finished list and a hole on the first page both have an obvious cursor", async () => {
  const done = pages([{ ids: ["a"], nextPageToken: undefined }]);
  const finished = await contiguousPrefix(new Set(["a"]), done.list);
  assert.deepEqual(finished.ids, ["a"]);
  assert.equal(finished.nextToken, "");
  assert.equal(finished.exhausted, true);

  const hole = pages([{ ids: ["a", "b"], nextPageToken: "1" }]);
  const open = await contiguousPrefix(new Set(["a"]), hole.list);
  assert.deepEqual(open.ids, []);
  assert.equal(open.nextToken, undefined);
});

test("extending a prefix keeps Gmail's order and does not duplicate", () => {
  assert.deepEqual(extendPrefix(["a", "b"], ["b", "c"]), ["a", "b", "c"]);
});

test("the first screen of a list is a short page", () => {
  assert.equal(FIRST_LIST_ROWS, 20);
  const full = olderQuery({ kind: "mailbox", mailbox: "drafts" });
  assert.equal(full?.pageSize, 50);
  assert.equal(firstListQuery(full!).pageSize, 20);
  assert.equal(firstListQuery(full!).key, "box:drafts");
  const search = { key: "q:search", query: "lease", pageSize: 30 };
  assert.equal(firstListQuery(search).pageSize, 20);
  const short = { key: "box:drafts", labelIds: ["DRAFT"], pageSize: 10 };
  assert.equal(firstListQuery(short), short);
});

test("background fill stops at the cap and when Gmail has no more", () => {
  assert.equal(OLDER_PREFETCH_THREADS, 5000);
  assert.equal(olderPrefetchRoom(0, false), true);
  assert.equal(olderPrefetchRoom(4999, false), true);
  assert.equal(olderPrefetchRoom(5000, false), false);
  assert.equal(olderPrefetchRoom(10, true), false);
});

test("the sidebar fill is the threads on hand against the cap", () => {
  assert.deepEqual(listFillProgress(1200, false, true), { have: 1200, goal: 5000 });
  assert.equal(listFillProgress(1200, false, false), null);
  assert.equal(listFillProgress(1200, true, true), null);
  assert.equal(listFillProgress(5000, false, true), null);
});

test("an open-ended fill never steps the percent backward", () => {
  const at = (have: number) => {
    const goal = Math.ceil(Math.max(have + 1, have / 0.75));
    return { have, goal };
  };
  const earlier = at(4500);
  const later = at(4501);
  assert.equal(Math.floor((earlier.have / earlier.goal) * 100), 75);
  assert.equal(Math.floor((later.have / later.goal) * 100), 74);
  assert.deepEqual(forwardFill(earlier, later, true), earlier);
  assert.deepEqual(forwardFill(later, at(4509), true), at(4509));
  assert.deepEqual(forwardFill(earlier, { have: 100, goal: 5000 }, false), { have: 100, goal: 5000 });
  assert.equal(forwardFill(earlier, null, true), null);
});

test("a page is shown only through the first thread that is not ready", () => {
  const ready = new Set(["a", "c"]);
  assert.equal(readyPrefixLength(["a", "b", "c"], ready), 1);
  assert.equal(readyPrefixLength(["a", "c"], ready), 2);
  assert.equal(readyPrefixLength(["b"], ready), 0);
  assert.equal(readyPrefixLength([], ready), 0);
});

test("new mail is added at the front of lists that already have a prefix", () => {
  const next = admitToPrefixes(
    { "box:inbox": ["old"] },
    [{ gmailThreadID: "new", mailbox: "inbox", inboxTab: "primary", unread: true }],
  );
  assert.deepEqual(next["box:inbox"], ["new", "old"]);
  assert.deepEqual(next["box:tab:primary"], undefined);
  const withTab = admitToPrefixes(next, [{ gmailThreadID: "new", mailbox: "inbox", inboxTab: "primary", unread: true }]);
  assert.equal(withTab["box:tab:primary"], undefined);
  const sentReply = admitToPrefixes(
    { "box:sent": ["old"] },
    [{ gmailThreadID: "reply", mailbox: "inbox", inSent: true }],
  );
  assert.deepEqual(sentReply["box:sent"], ["reply", "old"]);
  assert.equal(sentReply["box:inbox"], undefined);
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

test("plain Gmail search includes trash and excludes spam; in:anywhere keeps spam", () => {
  assert.deepEqual(gmailSearchRequest("invoice"), { query: "invoice -in:spam", includeSpamTrash: true });
  assert.deepEqual(gmailSearchRequest("in:trash invoice"), { query: "in:trash invoice -in:spam", includeSpamTrash: true });
  assert.deepEqual(gmailSearchRequest("in:spam win"), { query: "in:spam win", includeSpamTrash: true });
  assert.deepEqual(gmailSearchRequest("in:anywhere fees"), { query: "in:anywhere fees", includeSpamTrash: true });
  assert.deepEqual(gmailListWithTrash("has:attachment lease.pdf"), {
    query: "has:attachment lease.pdf -in:spam",
    includeSpamTrash: true,
  });
  assert.equal(gmailQueryIncludesSpam("invoice"), false);
  assert.equal(gmailQueryIncludesSpam("in:spam"), true);
  assert.equal(gmailQueryIncludesSpam("in:anywhere"), true);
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

test("archive stays off the All Mail prefix", () => {
  const next = admitToPrefixes(
    { "q:all": ["old"], "q:unread": ["old"], "box:archive": ["old"] },
    [{ gmailThreadID: "filed", mailbox: "archive", unread: true }],
  );
  assert.deepEqual(next["q:all"], ["old"]);
  assert.deepEqual(next["box:archive"], ["filed", "old"]);
  assert.deepEqual(next["q:unread"], ["filed", "old"]);
});

test("admitToPrefixes also admits dual-mailbox threads to Spam/Trash", () => {
  const next = admitToPrefixes(
    { "box:spam": ["old"], "box:trash": ["old"], "box:inbox": ["old"] },
    [{ gmailThreadID: "new", mailbox: "inbox", inboxTab: "primary", inSpam: true, inTrash: true }],
  );
  assert.deepEqual(next["box:spam"], ["new", "old"]);
  assert.deepEqual(next["box:trash"], ["new", "old"]);
  assert.deepEqual(next["box:inbox"], ["new", "old"]);
});
