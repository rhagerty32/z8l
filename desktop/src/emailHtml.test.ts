import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { emailHtmlForBubble, emailHtmlForRawDocument, messageBubbleHtml, messageBubblePlain, parseForwardedThread } from "./emailHtml.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  DOMParser: win.DOMParser,
  Node: win.Node,
  HTMLElement: win.HTMLElement,
  HTMLBRElement: win.HTMLBRElement,
});

test("a marketing stack drops logos, the hero, and the duplicate mobile copy", () => {
  const html = emailHtmlForBubble(`
    <table>
      <tr><td><a href="https://example.com/logo"><img src="https://cdn.example/logo.png" alt="Capital One" width="320" height="48"></a></td></tr>
      <tr><td><a href="https://example.com/hero"><img src="https://cdn.example/hero.png" alt="" width="600" height="360"></a></td></tr>
      <tr><td><a href="https://example.com/hero-2"><img src="https://cdn.example/hero.png" alt=""></a></td></tr>
      <tr><td>Your TransUnion credit report has been updated.</td></tr>
    </table>
  `);
  assert.match(html, /credit report has been updated/);
  assert.doesNotMatch(html, /<img/i);
});

test("photos a person embedded stay, including one ordinary remote picture", () => {
  const html = emailHtmlForBubble(`
    <p>Look at the dock.</p>
    <img src="cid:photo1" alt="dock">
    <img src="https://example.com/sunset.jpg" alt="sunset">
  `);
  assert.match(html, /cid:photo1/);
  assert.match(html, /sunset\.jpg/);
  assert.match(html, /Look at the dock/);
});

test("several unlinked photos stay even when a logo is removed", () => {
  const html = emailHtmlForBubble(`
    <p>From the hike.</p>
    <img src="https://example.com/one.jpg" alt="ridge">
    <img src="https://example.com/two.jpg" alt="lake">
    <img src="https://example.com/three.jpg" alt="camp">
    <img src="https://cdn.example/logo.png" alt="Acme logo" width="180" height="40">
  `);
  assert.match(html, /one\.jpg/);
  assert.match(html, /two\.jpg/);
  assert.match(html, /three\.jpg/);
  assert.doesNotMatch(html, /logo\.png/);
});

test("paragraph margins stay as a blank line between blocks", () => {
  const html = emailHtmlForBubble(`
    <div style="font-size: 12pt">Hey Ryan &amp; Team,</div>
    <div style="margin-top: 1em; margin-bottom: 1em">Below is the current breakdown.</div>
    <div style="margin: 1em 0">I know some of these properties are already on the list.</div>
    <div style="margin-top: 0; margin-bottom: 0">Thanks!</div>
  `);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const divs = [...doc.querySelectorAll("div")];
  assert.equal(divs[0]?.className, "");
  assert.equal(divs[0]?.textContent, "Hey Ryan & Team,");
  assert.equal(divs[1]?.classList.contains("z8l-gap-before"), true);
  assert.equal(divs[1]?.classList.contains("z8l-gap-after"), true);
  assert.equal(divs[2]?.classList.contains("z8l-gap-before"), true);
  assert.equal(divs[2]?.classList.contains("z8l-gap-after"), true);
  assert.equal(divs[3]?.className, "");
});

test("a data table stays a grid inside the message, and a layout table does not", () => {
  const html = emailHtmlForBubble(`
    <p>Below is the current breakdown.</p>
    <table>
      <tr><td>Property / Site</td><td>EGPS Revenue Share</td><td>Discount Allowance</td></tr>
      <tr><td>1045. Tradewind Resorts</td><td>5%</td><td>—</td></tr>
      <tr><td>1046. DoubleTree New Bern</td><td>10%</td><td>—</td></tr>
    </table>
    <table><tr><td>Thanks!</td></tr></table>
  `);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const grid = doc.querySelector("table.z8l-grid");
  assert.ok(grid);
  assert.equal(grid?.parentElement?.className, "z8l-grid-scroll");
  assert.equal(grid?.parentElement?.parentElement?.querySelector("[data-z8l-grid-full]")?.getAttribute("aria-label"), "View full screen");
  assert.equal(grid?.querySelectorAll("tr").length, 3);
  assert.equal(grid?.querySelector("tr")?.className, "z8l-grid-head");
  assert.match(grid?.textContent ?? "", /Tradewind Resorts/);
  assert.equal(doc.querySelectorAll("table").length, 1);
  assert.match(html, /Thanks!/);
});

test("a gmail quote starts collapsed behind the ellipsis, and the signature stays out", () => {
  const html = emailHtmlForRawDocument(
    `<div>I think it's working</div><div class="gmail_quote"><div class="gmail_attr">On Sat wrote:</div><blockquote class="gmail_quote">Yoooo how's it going?</blockquote></div><div class="gmail_signature">Ryan Hagerty</div>`,
    { gmailQuotes: true },
  );
  const doc = new DOMParser().parseFromString(html, "text/html");
  const quote = doc.querySelector("div.gmail_quote");
  const toggle = quote?.previousElementSibling;
  assert.equal(quote?.classList.contains("z8l-quote-collapsed"), true);
  assert.equal(toggle?.getAttribute("data-z8l-quote-toggle"), "");
  assert.equal(toggle?.getAttribute("aria-expanded"), "false");
  assert.equal(doc.querySelectorAll("[data-z8l-quote-toggle]").length, 1);
  const signature = doc.querySelector(".gmail_signature");
  assert.equal(quote?.contains(signature), false);
  assert.match(html, /padding:18px 22px 22px/);
});

test("a shared outlook body peels the signature and keeps paragraph gaps", () => {
  const html = messageBubbleHtml(
    {
      id: "shared:outlook-sig",
      from: "lorenzo@evolutionpgs.com",
      body: "Could you update the invoice?\n\r\n\r\nThank you!\n\r\n\r\nLorenzo Melone\n\r\n\r\nProject Manager\n\r\n\r\nMobile: (773) 339-1051",
      htmlBody: `<div>Could you update the invoice?</div><div style="margin-top: 1em; margin-bottom: 1em">Thank you!</div><div id="Signature"><p>Lorenzo Melone</p><p>Project Manager</p><p>Mobile: (773) 339-1051</p></div>`,
    },
    { hideSignature: true, senderName: "Lorenzo Melone" },
  );
  assert.match(html, /Could you update the invoice/);
  assert.match(html, /Thank you!/);
  assert.match(html, /z8l-gap-before/);
  assert.doesNotMatch(html, /339-1051/);
  assert.doesNotMatch(html, /Project Manager/);
});

test("a forwarded outlook chain becomes separate messages, oldest first, and keeps the image", () => {
  const raw = `<div>Can you explain why this is?</div><div id="Signature"><p>Lorenzo Melone</p><p>Project Manager</p><p>Mobile: (773) 339-1051</p></div><div id="divRplyFwdMsg"><font><b>From:</b> Kyle Jones &lt;kjones@twresort.com&gt;<br><b>Sent:</b> Thursday, December 10, 2026 3:06 PM<br><b>To:</b> Ana Prado<br><b>Subject:</b> Re: Parking disput</font><div>calling in the big guns</div><div id="x_divRplyFwdMsg"><font><b>From:</b> Ana Prado &lt;aprado@twresort.com&gt;<br><b>Sent:</b> Thursday, December 10, 2026 2:35 PM<br><b>To:</b> Security Managers<br><b>Subject:</b> Fw: Parking disput</font><div class="elementToProof"><img src="z8l-blob://local/shot.png" alt="Transactions" style="max-width:1423px"></div><p>Could you help me with this?</p><div id="x_x_divRplyFwdMsg"><font><b>From:</b> Lisa Marlett &lt;lmarlett@twresort.com&gt;<br><b>Sent:</b> Thursday, December 10, 2026 11:38 AM<br><b>To:</b> Front Desk<br><b>Subject:</b> Parking disput</font><p>This is the second time the guest has given her info.</p></div></div></div>`;
  const bubble = messageBubbleHtml(
    { id: "fwd-1", from: "lorenzo@evolutionpgs.com", body: "Can you explain why this is?", htmlBody: raw },
    { hideSignature: true, senderName: "Lorenzo Melone" },
  );
  assert.match(bubble, /Can you explain why this is/);
  assert.doesNotMatch(bubble, /339-1051/);
  assert.doesNotMatch(bubble, /cid:image002/);
  const notes = parseForwardedThread(raw);
  assert.equal(notes.length, 3);
  assert.equal(notes[0]?.name, "Lisa Marlett");
  assert.match(notes[0]?.html ?? "", /second time/);
  assert.equal(notes[1]?.name, "Ana Prado");
  assert.equal(notes[1]?.email, "aprado@twresort.com");
  assert.match(notes[1]?.html ?? "", /Could you help me with this/);
  assert.match(notes[1]?.html ?? "", /z8l-blob:\/\/local\/shot\.png/);
  assert.equal(notes[2]?.name, "Kyle Jones");
  assert.match(notes[2]?.html ?? "", /calling in the big guns/);
  assert.doesNotMatch(notes[2]?.html ?? "", /shot\.png/);
  assert.doesNotMatch(notes.map((note) => note.html).join("\n"), /339-1051/);
  for (const note of notes) {
    assert.doesNotMatch(note.html, /\bSent:/);
    assert.doesNotMatch(note.html, /\bSubject:/);
    assert.doesNotMatch(note.html, /\bTo:/);
    assert.doesNotMatch(note.html, /@twresort\.com/);
  }
});

test("plain shared text drops the signature and the extra outlook breaks", () => {
  const plain = messageBubblePlain(
    {
      id: "shared:outlook-plain",
      from: "lorenzo@evolutionpgs.com",
      body: "Could you update the invoice?\n\r\n\r\nThank you!\n\r\n\r\nLorenzo Melone\n\r\n\r\nProject Manager\n\r\n\r\nMobile: (773) 339-1051",
    },
    { hideSignature: true, senderName: "Lorenzo Melone" },
  );
  assert.match(plain, /Could you update the invoice/);
  assert.doesNotMatch(plain, /\r/);
  assert.doesNotMatch(plain, /339-1051/);
  assert.doesNotMatch(plain, /\n{3,}/);
});
