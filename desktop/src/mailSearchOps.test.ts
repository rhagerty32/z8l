import assert from "node:assert/strict";
import test from "node:test";

const {
  HAS_VALUES,
  CATEGORY_VALUES,
  normalizeCategory,
  htmlHasDrive,
  htmlHasDocument,
  htmlHasSpreadsheet,
  htmlHasPresentation,
  htmlHasYoutube,
  messageHtml,
  aroundMatch,
  parseAroundQuery,
  listIdMatches,
  deliveredToMatches,
  rfcMessageIdMatches,
} = await import("./mailSearchOps.ts");

test("HAS_VALUES lists Gmail has: operators", () => {
  assert.deepEqual(
    HAS_VALUES.map((item) => item.id),
    ["attachment", "drive", "document", "spreadsheet", "presentation", "youtube", "userlabels", "nouserlabels"],
  );
  for (const item of HAS_VALUES) {
    assert.equal(typeof item.title, "string");
    assert.equal(item.title.length > 0, true);
    assert.equal(typeof item.subtitle, "string");
    assert.equal(item.subtitle.length > 0, true);
  }
});

test("CATEGORY_VALUES lists inbox categories including personal", () => {
  assert.deepEqual(
    CATEGORY_VALUES.map((item) => item.id),
    ["primary", "personal", "social", "promotions", "updates", "forums"],
  );
  for (const item of CATEGORY_VALUES) {
    assert.equal(typeof item.title, "string");
    assert.equal(item.title.length > 0, true);
  }
});

test("normalizeCategory maps personal to primary and allows a unique prefix", () => {
  assert.equal(normalizeCategory("primary"), "primary");
  assert.equal(normalizeCategory("personal"), "primary");
  assert.equal(normalizeCategory("PERSONAL"), "primary");
  assert.equal(normalizeCategory("social"), "social");
  assert.equal(normalizeCategory("promotions"), "promotions");
  assert.equal(normalizeCategory("updates"), "updates");
  assert.equal(normalizeCategory("forums"), "forums");
  assert.equal(normalizeCategory("soc"), "social");
  assert.equal(normalizeCategory("promo"), "promotions");
  assert.equal(normalizeCategory("up"), "updates");
  assert.equal(normalizeCategory("fo"), "forums");
  assert.equal(normalizeCategory("prim"), "primary");
  assert.equal(normalizeCategory("pers"), "primary");
  assert.equal(normalizeCategory("p"), null);
  assert.equal(normalizeCategory("unknown"), null);
  assert.equal(normalizeCategory(""), null);
});

test("htmlHasDrive detects drive.google.com links", () => {
  assert.equal(htmlHasDrive('<a href="https://drive.google.com/file/d/abc">file</a>'), true);
  assert.equal(htmlHasDrive("see https://DRIVE.GOOGLE.COM/open?id=1"), true);
  assert.equal(htmlHasDrive('<a href="https://docs.google.com/document/d/abc">doc</a>'), false);
  assert.equal(htmlHasDrive("no links here"), false);
});

test("htmlHasDocument detects docs.google.com/document links", () => {
  assert.equal(htmlHasDocument('<a href="https://docs.google.com/document/d/xyz/edit">Doc</a>'), true);
  assert.equal(htmlHasDocument("https://docs.google.com/spreadsheets/d/xyz"), false);
  assert.equal(htmlHasDocument("plain text"), false);
});

test("htmlHasSpreadsheet detects docs.google.com/spreadsheets links", () => {
  assert.equal(htmlHasSpreadsheet('<a href="https://docs.google.com/spreadsheets/d/xyz">Sheet</a>'), true);
  assert.equal(htmlHasSpreadsheet("https://docs.google.com/document/d/xyz"), false);
  assert.equal(htmlHasSpreadsheet(""), false);
});

test("htmlHasPresentation detects docs.google.com/presentation links", () => {
  assert.equal(htmlHasPresentation('<a href="https://docs.google.com/presentation/d/xyz">Slides</a>'), true);
  assert.equal(htmlHasPresentation("https://docs.google.com/spreadsheets/d/xyz"), false);
  assert.equal(htmlHasPresentation("slides attached"), false);
});

test("htmlHasYoutube detects youtube.com and youtu.be links", () => {
  assert.equal(htmlHasYoutube('<a href="https://www.youtube.com/watch?v=abc">video</a>'), true);
  assert.equal(htmlHasYoutube("https://youtu.be/abc123"), true);
  assert.equal(htmlHasYoutube("https://YOUTUBE.COM/embed/abc"), true);
  assert.equal(htmlHasYoutube("https://vimeo.com/123"), false);
  assert.equal(htmlHasYoutube("youtube is mentioned"), false);
});

test("messageHtml prefers htmlBody, then rawHtmlBody, then body", () => {
  assert.equal(messageHtml({ htmlBody: "<p>html</p>", rawHtmlBody: "<p>raw</p>", body: "plain" }), "<p>html</p>");
  assert.equal(messageHtml({ rawHtmlBody: "<p>raw</p>", body: "plain" }), "<p>raw</p>");
  assert.equal(messageHtml({ body: "plain" }), "plain");
  assert.equal(messageHtml({ htmlBody: "", rawHtmlBody: "", body: "plain" }), "plain");
  assert.equal(messageHtml({}), "");
});

test("parseAroundQuery reads holiday AROUND 10 vacation and quoted phrases", () => {
  assert.deepEqual(parseAroundQuery("holiday AROUND 10 vacation"), { left: "holiday", right: "vacation", distance: 10 });
  assert.deepEqual(parseAroundQuery("holiday around 10 vacation"), { left: "holiday", right: "vacation", distance: 10 });
  assert.deepEqual(parseAroundQuery('  "happy holiday" AROUND 5 "new year"  '), {
    left: "happy holiday",
    right: "new year",
    distance: 5,
  });
  assert.deepEqual(parseAroundQuery('"secret plan" around 3 birthday'), {
    left: "secret plan",
    right: "birthday",
    distance: 3,
  });
  assert.equal(parseAroundQuery("holiday vacation"), null);
  assert.equal(parseAroundQuery("holiday AROUND vacation"), null);
  assert.equal(parseAroundQuery("AROUND 10 vacation"), null);
  assert.equal(parseAroundQuery(""), null);
});

test("aroundMatch finds words within distance tokens in either order", () => {
  assert.equal(aroundMatch("please holiday vacation soon", "holiday", "vacation", 10), true);
  assert.equal(aroundMatch("vacation then later holiday", "holiday", "vacation", 10), true);
  assert.equal(aroundMatch("holiday one two three vacation", "holiday", "vacation", 3), true);
  assert.equal(aroundMatch("holiday one two three four vacation", "holiday", "vacation", 3), false);
  assert.equal(aroundMatch("holiday only", "holiday", "vacation", 10), false);
  assert.equal(aroundMatch("the happy holiday is near the new year party", "happy holiday", "new year", 5), true);
  assert.equal(aroundMatch("Holiday VACATION", "holiday", "vacation", 1), true);
  assert.equal(aroundMatch("", "holiday", "vacation", 10), false);
});

test("listIdMatches compares List-Id values case-insensitively", () => {
  assert.equal(listIdMatches("<info.example.com>", "info.example.com"), true);
  assert.equal(listIdMatches("Team List <team.example.com>", "team.example.com"), true);
  assert.equal(listIdMatches("announce@lists.example.com", "ANNOUNCE@lists.example.com"), true);
  assert.equal(listIdMatches("<info.example.com>", "other.example.com"), false);
  assert.equal(listIdMatches(undefined, "info.example.com"), false);
  assert.equal(listIdMatches("<info.example.com>", ""), false);
});

test("deliveredToMatches compares Delivered-To addresses case-insensitively", () => {
  assert.equal(deliveredToMatches("alias@example.com", "alias@example.com"), true);
  assert.equal(deliveredToMatches("Alias@Example.com", "alias@example.com"), true);
  assert.equal(deliveredToMatches("user+tag@example.com", "user+tag"), true);
  assert.equal(deliveredToMatches("alias@example.com", "other@example.com"), false);
  assert.equal(deliveredToMatches(undefined, "alias@example.com"), false);
  assert.equal(deliveredToMatches("alias@example.com", ""), false);
});

test("rfcMessageIdMatches compares Message-IDs after stripping brackets", () => {
  assert.equal(rfcMessageIdMatches("<abc123@mail.gmail.com>", "abc123@mail.gmail.com"), true);
  assert.equal(rfcMessageIdMatches("abc123@mail.gmail.com", "<abc123@mail.gmail.com>"), true);
  assert.equal(rfcMessageIdMatches("<ABC123@mail.gmail.com>", "abc123@mail.gmail.com"), true);
  assert.equal(rfcMessageIdMatches("<abc123@mail.gmail.com>", "other@mail.gmail.com"), false);
  assert.equal(rfcMessageIdMatches(undefined, "abc123@mail.gmail.com"), false);
  assert.equal(rfcMessageIdMatches("<abc123@mail.gmail.com>", ""), false);
});
