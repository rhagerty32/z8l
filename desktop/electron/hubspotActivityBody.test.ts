import assert from "node:assert/strict";
import test from "node:test";
import { hubspotActivityBodyToMarkdown } from "./hubspotActivityBody.js";

test("HubSpot rich-text note HTML keeps headings, bold, lists and links", () => {
  const markdown = hubspotActivityBodyToMarkdown(
    "<p><strong>Summary</strong></p><ul><li>Embassy Suites: contract <strong>executed</strong></li>" +
      '<li>Source: <a href="https://read.ai/report">Read.ai</a> summary</li></ul>' +
      "<h3>Next steps</h3><ol><li>Send quote</li><li>Book walk</li></ol>",
  );
  assert.match(markdown, /\*\*Summary\*\*/);
  assert.match(markdown, /- Embassy Suites: contract \*\*executed\*\*/);
  assert.match(markdown, /\[Read\.ai\]\(https:\/\/read\.ai\/report\)/);
  assert.match(markdown, /### Next steps/);
  assert.match(markdown, /1\. Send quote/);
  assert.match(markdown, /2\. Book walk/);
});

test("scripts, unsafe links and tracking images are dropped", () => {
  const markdown = hubspotActivityBodyToMarkdown(
    '<p>Hi<script>alert(1)</script> <a href="javascript:alert(2)">there</a></p>' +
      '<img src="https://tracker.example/pixel.gif" alt="">' +
      '<p><code>SPOT-3117</code> &amp; done</p>',
  );
  assert.equal(markdown.includes("alert"), false);
  assert.equal(markdown.includes("javascript:"), false);
  assert.equal(markdown.includes("tracker.example"), false);
  assert.match(markdown, /`SPOT-3117` & done/);
});

test("markdown and plain bodies pass through untouched", () => {
  const body = "Prep: Weekly Checkin\n\n**Summary**\n\n- One\n- Two";
  assert.equal(hubspotActivityBodyToMarkdown(body), body);
});
