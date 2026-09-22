import assert from "node:assert/strict";
import test from "node:test";
import { decodeHtmlEntities } from "./htmlEntities.js";

test("decodes Gmail snippet apostrophes and common entities in one pass", () => {
  assert.equal(
    decodeHtmlEntities("We&#39;ve put in two requests. We&#39;"),
    "We've put in two requests. We'",
  );
  assert.equal(decodeHtmlEntities("A &amp; B &quot;quoted&quot; &lt;tag&gt;"), 'A & B "quoted" <tag>');
  assert.equal(decodeHtmlEntities("space&nbsp;here &#x27;hex&#x27;"), "space\u00a0here 'hex'");
  assert.equal(decodeHtmlEntities("already We've"), "already We've");
  assert.equal(decodeHtmlEntities("keep &amp;#39; one pass"), "keep &#39; one pass");
});
