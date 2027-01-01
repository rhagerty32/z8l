import assert from "node:assert/strict";
import test from "node:test";
import {
  markdownPlainText,
  parseHubSpotMarkdown,
  safeMarkdownHref,
  type MarkdownBlock,
} from "./hubspotMarkdown.ts";

function kinds(blocks: MarkdownBlock[]): string[] {
  return blocks.map((block) => block.kind);
}

test("note markdown: heading, bold, bullets, link, code", () => {
  const blocks = parseHubSpotMarkdown(
    [
      "Spot Parking x RevPass | Weekly Checkin",
      "Date: Wed Dec 30, 2026",
      "",
      "**Summary**",
      "",
      "- Embassy Suites: contract **executed**, go-live in 21 business days",
      "- See [Read.ai](https://read.ai/report) and `SPOT-3117`",
      "",
      "## Next steps",
      "1. Send the quote",
      "2. Book the site walk",
    ].join("\n"),
    { dropTitle: "Spot Parking x RevPass | Weekly Checkin" },
  );
  assert.deepEqual(kinds(blocks), ["paragraph", "heading", "list", "heading", "list"]);
  const list = blocks[2];
  assert.equal(list.kind, "list");
  if (list.kind === "list") {
    assert.equal(list.items.length, 2);
    assert.match(JSON.stringify(list.items[0].inlines), /"kind":"strong"/);
    assert.match(JSON.stringify(list.items[1].inlines), /https:\/\/read\.ai\/report/);
    assert.match(JSON.stringify(list.items[1].inlines), /"kind":"code"/);
  }
});

test("plain-text prep note: section labels become headings, metadata stays prose", () => {
  const blocks = parseHubSpotMarkdown(
    [
      "Prep: Spot Parking x RevPass | Weekly Checkin",
      "Attendees (invited): Carly Houman, Ashley Foggett",
      "",
      "Done since Dec 23",
      "Tradewinds fix pushed to production.",
      "",
      "Spot owes",
      "- Receipts show fees (SPOT-3117)",
      "- Interim portal config (SPOT-3039)",
    ].join("\n"),
    { dropTitle: "Spot Parking x RevPass | Weekly Checkin" },
  );
  assert.deepEqual(kinds(blocks), ["paragraph", "heading", "paragraph", "heading", "list"]);
});

test("unsafe links and raw HTML never become links or markup", () => {
  const blocks = parseHubSpotMarkdown(
    "[click](javascript:alert(1)) <script>alert(2)</script> [ok](https://example.com/a?b=1) www.example.com",
  );
  const json = JSON.stringify(blocks);
  assert.equal(json.includes("javascript:"), false);
  assert.match(json, /https:\/\/example\.com\/a\?b=1/);
  assert.equal(safeMarkdownHref("javascript:alert(1)"), null);
  assert.equal(safeMarkdownHref("https://user:pass@example.com"), null);
  assert.equal(safeMarkdownHref("mailto:ryan@spotparking.com"), "mailto:ryan@spotparking.com");
});

test("fenced code, quote, table, task list, nested list", () => {
  const blocks = parseHubSpotMarkdown(
    [
      "```",
      "const x = **not bold**;",
      "```",
      "",
      "> quoted **words**",
      "",
      "| Lot | Spaces |",
      "| --- | ---: |",
      "| North | 120 |",
      "",
      "- [x] Done thing",
      "- [ ] Open thing",
      "  - nested item",
    ].join("\n"),
  );
  assert.deepEqual(kinds(blocks), ["code", "quote", "table", "list"]);
  const list = blocks[3];
  if (list.kind === "list") {
    assert.equal(list.items[0].checked, true);
    assert.equal(list.items[1].checked, false);
    assert.equal(list.items[1].children[0]?.kind, "list");
  }
});

test("plain text helper strips markdown for titles and previews", () => {
  assert.equal(
    markdownPlainText("**Summary** — see [notes](https://example.com) and `code`"),
    "Summary — see notes and code",
  );
});
