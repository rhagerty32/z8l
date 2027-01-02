import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { emailHtmlForBubble, emailHtmlForRawDocument, forwardedNotesForMessage, messageBubbleHtml, messageBubblePlain, messageForwardSource, messageUsesRichPreview, parseForwardedSent, parseForwardedThread } from "./emailHtml.ts";
import { isRichLayoutEmail } from "./emailLayout.ts";
import type { Message } from "./types.ts";

const win = new Window();
Object.assign(globalThis, {
  window: win,
  document: win.document,
  DOMParser: win.DOMParser,
  Node: win.Node,
  HTMLElement: win.HTMLElement,
  HTMLBRElement: win.HTMLBRElement,
});

test("Gemini next steps drop the footer and keep a Linear action", () => {
  const html = emailHtmlForBubble(`
    <div role="heading">Suggested next steps</div>
    <table>
      <tr><td><img src="https://gstatic.com/meet/symbols/arrow_right_alt_blue_48px.png" width="24" height="24" alt=""></td><td>[Trystan Henry] Provide a scope of work: for the Buffalo Sabres project.</td></tr>
    </table>
    <a class="artifact-chip" href="https://docs.google.com/document/d/FILE/edit"><span>Notes by Gemini</span></a>
    <a href="https://google.qualtrics.com/jfe/form/SV_example">Is the content of this email helpful?</a>
    <div role="contentinfo"><address>Google LLC, 1600 Amphitheatre Parkway, Mountain View, CA 94043, USA</address><div>You have received this email because meeting artifacts were initiated in Google Meet.</div></div>
  `);
  assert.match(html, /class="z8l-note-action"/);
  assert.match(html, /data-linear-title="Provide a scope of work"/);
  assert.match(html, /class="z8l-note-who"/);
  assert.match(html, /Trystan Henry/);
  assert.doesNotMatch(html, /\[Trystan Henry\]/);
  assert.match(html, /Provide a scope of work: for the Buffalo Sabres project/);
  assert.doesNotMatch(html, /Notes by Gemini/);
  assert.doesNotMatch(html, /helpful/);
  assert.doesNotMatch(html, /Amphitheatre/);
  assert.doesNotMatch(html, /meeting artifacts/);
  assert.doesNotMatch(html, /<img/i);
});

test("a person mention stays a chip link in the bubble", () => {
  const html = emailHtmlForBubble(
    `<div>Ask <a class="z8l-mention" contenteditable="false" href="mailto:maya@northline.co" data-mention="maya@northline.co">Maya Chen</a> tomorrow.</div>`,
  );
  assert.match(html, /class="z8l-mention"/);
  assert.match(html, /href="mailto:maya@northline.co"/);
  assert.match(html, /data-mention="maya@northline.co"/);
  assert.match(html, /Maya Chen/);
  assert.doesNotMatch(html, /target=/i);
  assert.doesNotMatch(html, /contenteditable/i);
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

test("HubSpot recording notes split each action and drop the footer", () => {
  const html = emailHtmlForBubble(`
    <h1>EPGS x Spot Call - Your recording and follow-ups are ready</h1>
    <p>Review the details and follow up.</p>
    <p><a href="https://app.hubspot.com/recording/1">Review recording and follow-ups</a></p>
    <p><strong>Action items:</strong></p>
    <ul>
      <li>Ashley Foggett: Contact the Waterfall representative about the duplicate bank transaction names</li>
      <li>Carly Houman: Follow up with Jeff about the Hotel Alba payment and update Pitch by 3:15, or sooner</li>
    </ul>
    <p><a href="https://app.hubspot.com/follow">Generate follow-up email in HubSpot</a></p>
    <p>This email was sent to ryan@spotparking.com because the notification is turned on.</p>
    <p>Do you want to stop receiving these emails?</p>
    <div>HubSpot, Inc.<br>2 Canal Park Cambridge<br>MA 02141, United States</div>
  `);
  assert.match(html, /class="z8l-note-who"/);
  assert.match(html, /class="z8l-linear-make"/);
  assert.match(html, /data-linear-assignee="Ashley Foggett"/);
  assert.match(html, /data-linear-title="Contact the Waterfall representative/);
  assert.match(html, /Ashley Foggett/);
  assert.match(html, /Contact the Waterfall representative/);
  assert.match(html, /3:15/);
  assert.match(html, /Generate follow-up email/);
  assert.doesNotMatch(html, /Ashley Foggett:/);
  assert.doesNotMatch(html, /This email was sent/);
  assert.doesNotMatch(html, /Canal Park/);
});

test("Read AI action sentences get a name, a task, and a Linear button", () => {
  const html = emailHtmlForBubble(`
    <div>Action Items</div>
    <table><tr><td>•</td><td>Carly will speak with Jeff about the Hotel Alba payment and update Pitch by 3:15 at the latest.</td></tr></table>
    <table><tr><td>•</td><td>Joshua will coordinate with Ashley on the financial integration.</td></tr></table>
    <p><a href="https://read.ai/report">See all 8 action items</a></p>
  `);
  assert.match(html, /data-linear-assignee="Carly"/);
  assert.match(html, /data-linear-assignee="Joshua"/);
  assert.match(html, /speak with Jeff/);
  assert.match(html, /3:15/);
  assert.match(html, /See all 8 action items/);
  assert.doesNotMatch(html, /Carly will speak/);
});

test("a stripe dispute notice stays a normal bubble", () => {
  const html = `
    <table width="600" bgcolor="#f6f9fc"><tr><td>
      <table width="600" bgcolor="#ffffff"><tr><td>
        <img src="https://cdn.example/stripe-logo.png" alt="Stripe" width="70" height="29">
        <p>Hi Spot Parking,</p>
        <p>The outcome of your dispute is still pending. Invoice number 1042.</p>
        <table>
          <tr><td>Dispute ID</td><td>du_1UkEQW</td></tr>
          <tr><td>Reason</td><td>Credit not processed</td></tr>
          <tr><td>Network reason code</td><td>13.7</td></tr>
        </table>
        <img src="https://cdn.example/spacer.gif" width="1" height="1" alt="">
        <img src="https://cdn.example/pixel.gif" width="1" height="1" alt="">
      </td></tr></table>
    </td></tr></table>
  `;
  const message = {
    id: "stripe-dispute",
    from: "notifications@stripe.com",
    body: "The outcome of your dispute is still pending.",
    htmlBody: html,
  } as Message;
  assert.equal(isRichLayoutEmail(html, { subject: "Your dispute", plainBody: message.body, from: message.from }), true);
  assert.equal(messageUsesRichPreview(message, "Your dispute"), false);
  assert.match(messageBubbleHtml(message), /z8l-grid/);
  assert.doesNotMatch(messageBubbleHtml(message), /<img/i);
});

test("a designed recap with an unsubscribe footer stays a rich HTML card", () => {
  const html = `
    <table role="presentation" width="600" bgcolor="#ffffff"><tr><td>
      <img src="https://cdn.example/logo.png" alt="Vanta" width="140">
      <h1>Look what your team built this year</h1>
      <p>Every document submitted added up.</p>
      <p><a href="https://example.com/u">unsubscribe here</a> or <a href="https://example.com/p">manage your preferences</a>.</p>
      <p>Copyright © 2026 Vanta. 655 Montgomery Street.</p>
    </td></tr></table>
  `;
  const message = { id: "vanta-recap", from: "noreply@vanta.com", body: "Look what your team built", htmlBody: html } as Message;
  assert.equal(messageUsesRichPreview(message, "Your 2026 recap"), true);
});

test("a recap mail drops the logo and the legal footer", () => {
  const html = emailHtmlForBubble(`
    <img src="https://cdn.example/vanta-email/t-vanta-light.png" alt="Vanta" width="140">
    <img src="https://cdn.example/recap-cards.png" alt="Cards from the 2026 Vanta recap" width="512">
    <p>YOUR 2026 RECAP</p>
    <h1>Look what your team built this year</h1>
    <p>Every document submitted added up.</p>
    <p><a href="https://example.com/recap">See your recap</a></p>
    <p>Thanks for building with us this year.</p>
    <p>If you'd rather not receive future emails from Vanta, <a href="https://example.com/u">unsubscribe here</a> or <a href="https://example.com/p">manage your preferences</a>.</p>
    <p>This message was produced and distributed by Vanta. 655 Montgomery Street, Suite 1600, San Francisco, CA, 94111. Copyright © 2026 Vanta. <a href="https://example.com/privacy">Privacy policy</a>.</p>
  `);
  assert.match(html, /Look what your team built/);
  assert.match(html, /See your recap/);
  assert.match(html, /Thanks for building/);
  assert.doesNotMatch(html, /<img/i);
  assert.doesNotMatch(html, /unsubscribe/i);
  assert.doesNotMatch(html, /Montgomery/);
  assert.doesNotMatch(html, /Privacy policy/i);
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

test("a hidden review preheader does not open the bubble", () => {
  const html = emailHtmlForBubble(`
    <div style="display:none;max-height:0;overflow:hidden;">No action needed — this sends automatically at 5:44 PM MT (in 1 hour).</div>
    <div>Review Window</div>
    <div>Hey Bob, a question about citations.</div>
  `);
  assert.match(html, /Hey Bob/);
  assert.match(html, /Review Window/);
  assert.doesNotMatch(html, /in 1 hour/);
});

test("a leading outlook break does not sit above the greeting", () => {
  const html = emailHtmlForBubble(`
    <br><br>
    <div></div>
    <div><br></div>
    <div>Ryan - Are you free tomorrow?</div>
  `);
  assert.doesNotMatch(html, /^\s*<br/i);
  assert.match(html, /Ryan - Are you free tomorrow\?/);
  assert.equal(html.trimStart().startsWith("<br"), false);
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
    <table><tr><td>See the rates above.</td></tr></table>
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
  assert.match(html, /See the rates above/);
});

test("a stripe layout table stays text, and the dispute fields stay a grid", () => {
  const html = emailHtmlForBubble(`
    <table>
      <tr><td style="display: none !important; max-height: 0; mso-hide: all;">The dispute is now closed</td></tr>
    </table>
    <table>
      <tr><td colspan="3">&nbsp;</td></tr>
      <tr><td>&nbsp;</td><td><span>Dispute accepted and closed</span></td><td>&nbsp;</td></tr>
      <tr><td colspan="3">&nbsp;</td></tr>
    </table>
    <table>
      <tr><td colspan="2">DISPUTE INFORMATION</td></tr>
      <tr><td colspan="2">&nbsp;</td></tr>
      <tr><td>Dispute ID</td><td>du_1UnKx8K7Lss89Bwm3dwQXcuT</td></tr>
      <tr><td>Reason</td><td>Fraudulent</td></tr>
      <tr><td>Network reason code</td><td>4837</td></tr>
    </table>
  `);
  assert.doesNotMatch(html, /The dispute is now closed/);
  assert.match(html, /Dispute accepted and closed/);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const grids = [...doc.querySelectorAll("table.z8l-grid")];
  assert.equal(grids.length, 1);
  assert.match(grids[0]?.textContent ?? "", /4837/);
  assert.match(grids[0]?.textContent ?? "", /Fraudulent/);
  assert.doesNotMatch(grids[0]?.textContent ?? "", /Dispute accepted/);
  assert.equal(grids[0]?.querySelector("td")?.textContent?.replace(/\s+/g, " ").trim(), "DISPUTE INFORMATION");
});

test("a checklist of sentences stays in the message, not a spreadsheet", () => {
  const html = emailHtmlForBubble(`
    <div>Suggested next steps</div>
    <table>
      <tr><td><img src="https://example.com/arrow.png" width="24" height="24" alt=""></td><td>[Ada] Write the scope of work for the insurance review so the client can decide on an umbrella policy.</td></tr>
      <tr><td><img src="https://example.com/arrow.png" width="24" height="24" alt=""></td><td>[Rob] Install the panels after the break.</td></tr>
    </table>
  `);
  assert.equal(html.includes("z8l-grid"), false);
  assert.match(html, /Write the scope of work/);
  assert.match(html, /Install the panels/);
});

test("an inline message drops the quote without the raw-sheet padding", () => {
  const html = emailHtmlForRawDocument(
    `<div>I think it's working</div><img src="cid:logo"><div class="gmail_quote"><blockquote class="gmail_quote">Older mail</blockquote></div>`,
    { dropQuotes: true },
  );
  const doc = new DOMParser().parseFromString(html, "text/html");
  assert.equal(doc.querySelector(".gmail_quote"), null);
  assert.equal(doc.querySelector("[data-z8l-quote-toggle]"), null);
  assert.match(html, /I think it's working/);
  assert.doesNotMatch(html, /Older mail/);
  assert.doesNotMatch(html, /padding:18px 22px 22px/);
  const img = doc.querySelector("img");
  assert.equal(img?.classList.contains("z8l-img-reserve"), true);
  assert.match(img?.getAttribute("style") ?? "", /height:\s*160px/);
});

test("a sized picture keeps its box, and a cid picture gets a reserve box", () => {
  const sized = messageBubbleHtml({
    id: "img-sized",
    from: "a@b.com",
    body: "",
    htmlBody: `<p>See this</p><img src="cid:shot" width="320" height="180" alt="shot">`,
  });
  const sizedDoc = new DOMParser().parseFromString(sized, "text/html");
  const sizedImg = sizedDoc.querySelector("img");
  assert.equal(sizedImg?.getAttribute("width"), "320");
  assert.equal(sizedImg?.getAttribute("height"), "180");
  assert.match(sizedImg?.getAttribute("style") ?? "", /aspect-ratio/);
  assert.equal(sizedImg?.classList.contains("z8l-img-reserve"), false);

  const open = messageBubbleHtml({
    id: "img-open",
    from: "a@b.com",
    body: "",
    htmlBody: `<p>Logo</p><img src="cid:logo">`,
  });
  const openImg = new DOMParser().parseFromString(open, "text/html").querySelector("img");
  assert.equal(openImg?.classList.contains("z8l-img-reserve"), true);

  const rawOpen = emailHtmlForRawDocument(`<p>See this</p><img src="cid:shot" alt="shot">`);
  const rawOpenImg = new DOMParser().parseFromString(rawOpen, "text/html").querySelector("img");
  assert.equal(rawOpenImg?.classList.contains("z8l-img-reserve"), true);
  assert.match(rawOpenImg?.getAttribute("style") ?? "", /#f4f5f7/);
  assert.match(rawOpenImg?.getAttribute("style") ?? "", /height:\s*160px/);
});

test("a designed letter does not paint a gray 160px box on a logo or a fluid image", () => {
  const html = emailHtmlForRawDocument(`
    <table style="background:#502d3c;width:100%">
      <tr><td>
        <img src="https://cdn.example.test/brand-white.png" width="140" height="auto" alt="Brand">
      </td></tr>
    </table>
    <td class="img-icon-td" style="padding:0 45px" width="700">
      <img src="https://cdn.example.test/celebrate.gif" width="100%" alt="">
    </td>
    <img src="https://cdn.example.test/Lines_Spacers/1px.gif" width="100%" height="20" alt="">
  `);
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const img of doc.querySelectorAll("img")) {
    const style = img.getAttribute("style") ?? "";
    assert.doesNotMatch(style, /#f4f5f7/);
    assert.doesNotMatch(style, /height:\s*160px/);
  }
  const logo = doc.querySelector('img[alt="Brand"]');
  assert.equal(logo?.getAttribute("width"), "140");
});

test("a trailing thanks stays in the bubble when it is not a contact signature", () => {
  const html = messageBubbleHtml(
    {
      id: "thanks-signoff",
      from: "alex@northline.test",
      body: "Sounds great. We will order the two gates.\n\nThanks!",
      htmlBody:
        "<div dir=\"ltr\">Sounds great.<br><br>We will order the two gates. We have the other items here in stock.<br><br>Thanks!</div>",
    },
    { hideSignature: true, senderName: "Alex Rivera" },
  );
  assert.match(html, /Sounds great/);
  assert.match(html, /two gates/);
  assert.match(html, /Thanks!/);
});

test("shift-enter and paragraph gaps in a bubble keep their own breaks", () => {
  const html = emailHtmlForBubble(
    "<div>New line testing<br>single break<br><br>paragraph gap</div>",
  );
  assert.match(html, /New line testing<br>single break<br><br>paragraph gap/);
  assert.doesNotMatch(html, /testing<br><br>single/);
});

test("a generated reply quote and its leading spacer drop out of the bubble", () => {
  const html = emailHtmlForBubble(
    "<div>Thanks, I will take a look.</div><br>" +
      '<div class="gmail_quote"><div dir="ltr" class="gmail_attr">On Sun, Dec 20, 2026 at 5:04 PM Maya Chen wrote:<br></div>' +
      '<blockquote class="gmail_quote">Can you review the lot plan?</blockquote></div>',
  );
  assert.match(html, /Thanks, I will take a look/);
  assert.doesNotMatch(html, /wrote:/);
  assert.doesNotMatch(html, /gmail_quote/);
  assert.doesNotMatch(html, /lot plan/);
  assert.doesNotMatch(html, /<br\s*\/?>\s*$/i);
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
  assert.equal(notes.length, 2);
  assert.equal(notes[0]?.name, "Lisa Marlett");
  assert.match(notes[0]?.html ?? "", /second time/);
  assert.equal(notes[1]?.name, "Ana Prado");
  assert.equal(notes[1]?.email, "aprado@twresort.com");
  assert.match(notes[1]?.html ?? "", /Could you help me with this/);
  assert.match(notes[1]?.html ?? "", /z8l-blob:\/\/local\/shot\.png/);
  assert.doesNotMatch(notes.map((note) => note.html).join("\n"), /calling in the big guns/);
  assert.doesNotMatch(notes.map((note) => note.html).join("\n"), /339-1051/);
  for (const note of notes) {
    assert.doesNotMatch(note.html, /\bSent:/);
    assert.doesNotMatch(note.html, /\bSubject:/);
    assert.doesNotMatch(note.html, /\bTo:/);
    assert.doesNotMatch(note.html, /@twresort\.com/);
  }
});

test("an outlook forward that only has a signature still shows the original letter", () => {
  const raw = [
    '<div id="ms-outlook-mobile-signature">',
    "<p><b>Alex Rivera</b></p>",
    "<p>Project Manager</p>",
    "<p>Harborline Parking</p>",
    "<p>100 Harbor Blvd, Tampa, FL 33602</p>",
    "<p>Mobile: (555) 010-1051</p>",
    "<p>Office: (555) 010-5419</p>",
    "<p>www.harborline.test</p>",
    "</div>",
    '<hr style="display:inline-block;width:98%">',
    '<div id="divRplyFwdMsg"><font><b>From:</b> Jordan Lee &lt;jordan@fairbrook.test&gt;<br>',
    "<b>Sent:</b> Thursday, 31 December 2026 12:05:33<br>",
    "<b>To:</b> Alex Rivera &lt;alex@harborline.test&gt;<br>",
    "<b>Cc:</b> Sam Ortiz &lt;sam@fairbrook.test&gt;; Riley Chen &lt;riley@fairbrook.test&gt;<br>",
    "<b>Subject:</b> Lot glitches and payments</font>",
    "<div>&nbsp;</div></div>",
    '<div><table class="x_MsoTableGrid" border="1"><tr><td style="background:#FFE599"><b>Notice</b> Billing holds on lot 12.</td></tr></table>',
    "<div>Hello Alex,</div><div>Were you able to find the cause of the billing errors?</div></div>",
  ].join("");
  assert.equal(messageBubbleHtml({ id: "fw-sig-only", from: "alex@harborline.test", body: "", htmlBody: raw }, { hideSignature: true, senderName: "Alex Rivera" }).trim(), "");
  const notes = parseForwardedThread(raw);
  assert.equal(notes.length, 1);
  assert.equal(notes[0]?.name, "Jordan Lee");
  assert.equal(notes[0]?.email, "jordan@fairbrook.test");
  assert.match(notes[0]?.html ?? "", /billing errors/);
  assert.match(notes[0]?.html ?? "", /Hello Alex/);
  assert.match(notes[0]?.html ?? "", /Billing holds on lot 12/);
  assert.doesNotMatch(notes[0]?.subject ?? "", /Hello Alex/);
  assert.doesNotMatch(notes[0]?.html ?? "", /Harborline Parking/);
  assert.doesNotMatch(notes[0]?.html ?? "", /010-1051/);
  assert.doesNotMatch(notes[0]?.html ?? "", /Project Manager/);
});

test("an outlook reply that quotes the first message is not a forward", () => {
  const raw = `<div>Can you please remove the discount?</div><div id="divRplyFwdMsg"><font><b>From:</b> Lorenzo Melone &lt;LMelone@evolutionpgs.com&gt;<br><b>Sent:</b> Tuesday, December 8, 2026 5:15 PM<br><b>To:</b> Ryan Hagerty<br><b>Subject:</b> RevPass – Site Revenue Share</font><div>Below is the current breakdown.</div></div>`;
  assert.equal(parseForwardedThread(raw).length, 0);
  const chain = `<div>The split is wrong.</div><div id="divRplyFwdMsg"><font><b>From:</b> Lorenzo Melone &lt;LMelone@evolutionpgs.com&gt;<br><b>Sent:</b> Thursday, December 10, 2026 1:15 PM<br><b>To:</b> Ryan Hagerty<br><b>Subject:</b> Re: RevPass – Site Revenue Share</font><div>Please remove the allowance.</div><div id="x_divRplyFwdMsg"><font><b>From:</b> Lorenzo Melone &lt;LMelone@evolutionpgs.com&gt;<br><b>Sent:</b> Tuesday, December 8, 2026 5:15 PM<br><b>To:</b> Ryan Hagerty<br><b>Subject:</b> RevPass – Site Revenue Share</font><div>Below is the current breakdown.</div></div></div>`;
  assert.equal(parseForwardedThread(chain).length, 0);
  const plain = [
    "Can you please remove the discount?",
    "",
    "From: Lorenzo Melone <LMelone@evolutionpgs.com>",
    "Sent: Tuesday, December 8, 2026 5:15 PM",
    "To: Ryan Hagerty",
    "Subject: RevPass – Site Revenue Share",
    "",
    "Below is the current breakdown.",
  ].join("\n");
  assert.equal(parseForwardedThread(plain).length, 0);
});

test("an outlook reply quote stays out of the forwarded row", () => {
  const raw = `<div>I'm not sure a discount makes sense.</div><div id="divRplyFwdMsg"><font><b>From:</b> Cooper Young &lt;cooper@spotparking.com&gt;<br><b>Sent:</b> Tuesday, December 15, 2026 9:58 AM<br><b>To:</b> Moiz Ali<br><b>Subject:</b> Re: ACTION NEEDED: Final Report</font><div>I hope there is some remedy for that.</div></div>`;
  assert.equal(parseForwardedThread(raw).length, 0);
  const bubble = messageBubbleHtml(
    { id: "re-1", from: "cooper@spotparking.com", body: "I'm not sure a discount makes sense.", htmlBody: raw },
    { hideSignature: true },
  );
  assert.match(bubble, /discount makes sense/);
  assert.doesNotMatch(bubble, /remedy for that/);
});

test("a gmail forward keeps the whole letter, including the list and a quoted reply", () => {
  const raw = `<div dir="ltr"><br><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">---------- Forwarded message ---------<br>From: <strong class="gmail_sendername" dir="auto">Brandon Mendoza</strong> <span dir="auto">&lt;<a href="mailto:brandon@wavefx.com">brandon@wavefx.com</a>&gt;</span><br>Date: Mon, Dec 14, 2026 at 1:47 PM<br>Subject: AI Parking Camera System — 19 Tenant Parking Spaces<br>To: &lt;<a href="mailto:support@spotparking.app">support@spotparking.app</a>&gt;<br></div><br><br><div dir="ltr"><div>Hello,</div><div>My name is Brandon, and I'm reaching out on behalf of a property management company in New Bedford, Massachusetts.</div><div>We're looking into installing an automated parking monitoring system for 19 individually assigned tenant parking spaces.</div><ul><li>License plate recognition, along with vehicle make, model, and color.</li><li>Automatic alerts when an unauthorized vehicle occupies a reserved space.</li></ul><div>We're currently researching options before presenting a proposal to ownership.</div><div class="gmail_quote"><div class="gmail_attr">On Sat, Dec 5, 2026 Pat wrote:<br></div><blockquote class="gmail_quote">The gate was open.</blockquote></div></div></div></div>`;
  const bubble = messageBubbleHtml(
    { id: "gmail-fwd", from: "support@spotparking.com", body: "---------- Forwarded message ---------", htmlBody: raw },
    { hideSignature: true },
  );
  assert.doesNotMatch(bubble, /New Bedford/);
  const notes = parseForwardedThread(raw);
  assert.equal(notes.length, 1);
  assert.equal(notes[0]?.name, "Brandon Mendoza");
  assert.equal(notes[0]?.email, "brandon@wavefx.com");
  const html = notes[0]?.html ?? "";
  assert.match(html, /New Bedford/);
  assert.match(html, /19 individually assigned/);
  assert.match(html, /License plate recognition/);
  assert.match(html, /unauthorized vehicle/);
  assert.match(html, /proposal to ownership/);
  assert.match(html, /The gate was open/);
  assert.doesNotMatch(html, /Forwarded message/);
  assert.doesNotMatch(html, /gmail_attr/);
});

test("a forwarded note that is only a signature is marked as a forward", () => {
  const sig = `<div>${[
    "<div>Jack Kane</div>",
    "<div>SVP of Business Development and Client Solutions</div>",
    "<div>Evolution Parking &amp; Guest Services</div>",
    "<div>4350 W. Cypress St., Ste 250</div>",
    "<div>Tampa, Florida 33607</div>",
    "<div>Mobile: (860) 817-3134</div>",
    "<div>www.EvolutionPGS.com</div>",
    "<img src=\"https://cdn.example/logo.png\" alt=\"Evolution\">",
  ].join("")}</div>`;
  const raw = `<div dir="ltr"><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">---------- Forwarded message ---------<br>From: <strong class="gmail_sendername" dir="auto">Jack Kane</strong> <span dir="auto">&lt;<a href="mailto:jack@evolutionpgs.com">jack@evolutionpgs.com</a>&gt;</span><br>Date: Tue, Dec 9, 2026 at 2:17 PM<br>Subject: Exhibit A<br>To: cooper@spotparking.com<br></div><br><br>${sig}</div></div>`;
  const notes = parseForwardedThread(raw);
  assert.equal(notes.length, 1);
  assert.equal(notes[0]?.name, "Jack Kane");
  assert.equal(notes[0]?.signatureOnly, true);
  assert.equal(notes[0]?.html, "");
});

test("a chat forward with locale dates stays oldest first", () => {
  const raw = [
    `<div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>From: <strong>Ryan Hagerty</strong> &lt;ryan@spotparking.com&gt;<br>Date: December 16, 2026 at 6:12 PM<br>Subject: Fwd: Test<br>To: dean@spotparking.com<br></div><div>Can you respond to this for me</div></div>`,
    `<div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>From: <strong>Dean Smith</strong> &lt;dean@spotparking.com&gt;<br>Date: December 16, 2026 at 6:13 PM<br>Subject: Fwd: Test<br>To: ryan@spotparking.com<br></div><div>Sure</div></div>`,
  ].join("");
  const notes = parseForwardedThread(raw);
  assert.equal(notes.length, 2);
  assert.equal(notes[0]?.name, "Ryan Hagerty");
  assert.equal(notes[0]?.html.includes("Can you respond"), true);
  assert.equal(notes[1]?.name, "Dean Smith");
  assert.equal(notes[1]?.html.includes("Sure"), true);
  assert.equal(Number.isNaN(parseForwardedSent(notes[0]?.sent ?? "")), false);
  assert.ok(parseForwardedSent(notes[0]!.sent) < parseForwardedSent(notes[1]!.sent));
});

test("a note above a gmail forward stays out of the forwarded letter", () => {
  const raw = `<div>Can you look at this one?</div><div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>From: <strong>Brandon Mendoza</strong> &lt;brandon@wavefx.com&gt;<br>Date: Mon, Dec 14, 2026 at 1:47 PM<br>Subject: Cameras<br>To: support@spotparking.app<br></div><div>Hello from the lot.</div></div>`;
  const notes = parseForwardedThread(raw);
  assert.equal(notes.length, 1);
  assert.match(notes[0]?.html ?? "", /Hello from the lot/);
  assert.doesNotMatch(notes[0]?.html ?? "", /Can you look/);
});

test("the thread waits for settled HTML before it draws a forwarded rule", () => {
  const raw = `<div>Can you look at this one?</div><div class="gmail_quote"><div class="gmail_attr">---------- Forwarded message ---------<br>From: <strong>Brandon Mendoza</strong> &lt;brandon@wavefx.com&gt;<br>Date: Mon, Dec 14, 2026 at 1:47 PM<br>Subject: Cameras<br>To: support@spotparking.app<br></div><div>Hello from the lot.</div></div>`;
  assert.equal(forwardedNotesForMessage({ isPartial: true, body: "From: Bob\nSent: Monday\nTo: Ana\nSubject: Hi\n\nHello there." }).length, 0);
  assert.equal(forwardedNotesForMessage({ htmlBody: raw }).length, 0);
  assert.equal(forwardedNotesForMessage({ rawHtmlBody: raw.replace("Hello", `<img src="cid:shot">Hello`) }).length, 0);
  assert.equal(
    forwardedNotesForMessage({
      rawHtmlBody: raw.replace("Hello", `<img alt="cid:image002.png@01DA" src="z8l-blob://local/abc.png">Hello`),
    }).length,
    1,
  );
  assert.equal(forwardedNotesForMessage({ inviteHint: { via: "part" }, rawHtmlBody: raw }).length, 0);
  const notes = forwardedNotesForMessage({ rawHtmlBody: raw });
  assert.equal(notes.length, 1);
  assert.equal(notes[0]?.name, "Brandon Mendoza");
  const plain = forwardedNotesForMessage({
    body: "",
    quotedBody: [
      "---------- Forwarded message ---------",
      "From: Brandon Mendoza <brandon@wavefx.com>",
      "Date: Mon, Dec 14, 2026 at 1:47 PM",
      "Subject: AI Parking Camera System",
      "To: support@spotparking.app",
      "",
      "Hello,",
      "",
      "We need 19 cameras.",
    ].join("\n"),
  });
  assert.equal(plain.length, 1);
  assert.equal(plain[0]?.name, "Brandon Mendoza");
});

test("a plain forward with an empty visible body still parses from the quoted part", () => {
  const quoted = [
    "---------- Forwarded message ---------",
    "From: Brandon Mendoza <brandon@wavefx.com>",
    "Date: Mon, Dec 14, 2026 at 1:47 PM",
    "Subject: AI Parking Camera System",
    "To: support@spotparking.app",
    "",
    "Hello,",
    "",
    "We need 19 cameras.",
  ].join("\n");
  const source = messageForwardSource({ body: "", quotedBody: quoted });
  const notes = parseForwardedThread(source);
  assert.equal(notes.length, 1);
  assert.equal(notes[0]?.name, "Brandon Mendoza");
  assert.match(notes[0]?.html ?? "", /19 cameras/);
  assert.doesNotMatch(notes[0]?.html ?? "", /Forwarded message/);
});

test("a relative http-path link stays a link, and javascript hrefs do not", () => {
  const html = emailHtmlForBubble(
    `<p>See <a href="/mail/u/0/#inbox/abc">the thread</a>, <a href="./notes.html">notes</a>, and <a href="javascript:alert(1)">bad</a>.</p>`,
  );
  assert.match(html, /href="\/mail\/u\/0\/#inbox\/abc"/);
  assert.match(html, /href="\.\/notes\.html"/);
  assert.doesNotMatch(html, /javascript:/i);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const links = [...doc.querySelectorAll("a")];
  assert.equal(links.some((link) => link.getAttribute("href") === "/mail/u/0/#inbox/abc"), true);
  assert.equal(links.some((link) => (link.getAttribute("href") ?? "").toLowerCase().startsWith("javascript:")), false);
});

test("an Outlook receipt bubble keeps the letter and drops the brand footer", () => {
  const html = [
    "<!DOCTYPE html><html><head><title>Your X Subscription receipt</title></head><body>",
    "<!--[if mso]>",
    "<table><tr><td>",
    "<![endif]-->",
    "<div>You're now on Premium.</div>",
    "<div>You've moved from Ultra to Premium, as scheduled.</div>",
    "<div>Questions? Contact us at support@x.ai.</div>",
    "<!--[if mso]>",
    "</td></tr></table>",
    "<![endif]-->",
    "<div>SpaceXSI</div>",
    "<div>Download Cursor ·</div>",
    "<div>Download Grok Bot ·</div>",
    "<div>API Console ·</div>",
    "<div>Docs</div>",
    "<div>© 2026 SpaceX Super Intelligence LLC.</div>",
    "<div>800 W Cesar Chavez St., Austin, TX 78701, USA.</div>",
    "</body></html>",
  ].join("\n");
  const bubble = messageBubbleHtml(
    { id: "x-receipt-mso", from: "noreply@x.ai", body: "You're now on Premium.", htmlBody: html, rawHtmlBody: html },
    {
      hideSignature: true,
      senderName: "X Subscription",
      knownSignature: "SpaceXSI Team\n© 2026 SpaceX Super Intelligence LLC\n800 W Cesar Chavez St., Austin, TX 78701, USA",
    },
  );
  assert.match(bubble, /You're now on Premium/);
  assert.match(bubble, /moved from Ultra to Premium/);
  assert.doesNotMatch(bubble, /SpaceXSI/);
  assert.doesNotMatch(bubble, /Download Cursor/);
  assert.doesNotMatch(bubble, /Cesar Chavez/);
});

test("a designed invite drops the company-about footer and the street address", () => {
  const html = `
    <table role="presentation" width="600">
      <tr><td><img src="https://cdn.example.test/mark.png" alt="ExampleCo" width="120" height="32"></td></tr>
      <tr><td>Jordan Lee has invited you to Mockups</td></tr>
      <tr><td><img src="https://cdn.example.test/file-thumb.png" alt="Mockups thumbnail" width="540" height="280"></td></tr>
      <tr><td><a href="https://app.example.test/invite/abc">Accept invitation</a></td></tr>
      <tr><td>ExampleCo is where teams come together to create, test, and ship digital products and experiences.</td></tr>
      <tr><td>760 Market Street, Floor 10, San Francisco, CA, 94102</td></tr>
    </table>
  `;
  const bubble = emailHtmlForBubble(html);
  assert.match(bubble, /has invited you to Mockups/);
  assert.match(bubble, /Accept invitation/);
  assert.match(bubble, /file-thumb\.png/);
  assert.doesNotMatch(bubble, /is where teams come together/);
  assert.doesNotMatch(bubble, /760 Market Street/);
  assert.doesNotMatch(bubble, /mark\.png/);
});

test("an MJML login notice stays a rich HTML card even after the logo peels away", () => {
  const html = `
    <!--[if mso]><o:PixelsPerInch>96</o:PixelsPerInch><![endif]-->
    <div style="display:none;max-height:0;overflow:hidden;">Your Example Account has been accessed from a new IP address</div>
    <div class="mj-column-per-100 outlook-group-fix" style="max-width:600px">
      <table align="center" role="presentation" style="width:100%">
        <tr><td>
          <table role="presentation"><tr><td>
            <img alt="ExampleCo" src="https://cdn.example.test/logo-light.png" width="63" height="24">
          </td></tr></table>
        </td></tr>
        <tr><td>
          <h1>We've noticed a new login</h1>
          <p>Hi Alex Rivera,</p>
          <p>We're notifying you by email of a new login to your Example Account.</p>
          <p><strong>IP address:</strong> 203.0.113.50</p>
          <p>If you notice any suspicious activity, please <a href="https://accounts.example.test/change-password">change your password</a>.</p>
        </td></tr>
        <tr><td>ExampleCo Team</td></tr>
      </table>
    </div>
  `;
  const message = {
    id: "login-notice",
    from: "noreply@example.test",
    body: "We've noticed a new login",
    htmlBody: html,
  } as Message;
  assert.equal(isRichLayoutEmail(html, { subject: "New login to your Example Account", from: message.from }), true);
  assert.equal(messageUsesRichPreview(message, "New login to your Example Account"), true);
  assert.match(messageBubbleHtml(message), /We've noticed a new login/);
  assert.match(messageBubbleHtml(message), /change your password/);
});

test("a usage table stays a grid, including the data row under a support footer", () => {
  const html = [
    "<p>This is an automated notification for account: EXAMPLECO.</p>",
    "<p>The following wireless sim(s) has surpassed the preset current billing month threshold:</p>",
    '<table cellspacing="0" cellpadding="0" style="border-collapse:collapse">',
    '<tr style="background-color:#f2f2f2">',
    "<th>SIM Number</th><th>Data Plan</th><th>Data Usage (MB)</th><th>Monthly Threshold (MB)</th>",
    "</tr>",
    "<tr>",
    "<td>89148000000000000000</td><td>Example Plan 4 - Carrier GB</td><td>8250.02</td><td>8000.00</td>",
    "</tr>",
    "</table>",
    "<p>Example Wireless Technical Support<br>800-555-0100 (Option 3)</p>",
  ].join("");
  const bubble = emailHtmlForBubble(html, {
    senderName: "Example Wireless Alert",
    senderEmail: "alert@example-wireless.com",
    knownSignature: "Example Wireless Technical Support\n800-555-0100 (Option 3)",
    peelSignature: true,
  });
  const doc = new DOMParser().parseFromString(bubble, "text/html");
  const grid = doc.querySelector("table.z8l-grid");
  assert.ok(grid);
  assert.equal(grid?.querySelectorAll("tr").length, 2);
  assert.match(grid?.textContent ?? "", /SIM Number/);
  assert.match(grid?.textContent ?? "", /89148000000000000000/);
  assert.match(grid?.textContent ?? "", /8250\.02/);
  assert.doesNotMatch(bubble, /800-555-0100/);
});

test("a designed billing receipt stays a rich HTML card, including Outlook xmlns", () => {
  const preheader = `Your receipt from ExampleCo #1001-2345${"\u034F".repeat(24)}${"\u00AD".repeat(24)}`;
  const html = `
    <html xmlns="http://www.w3.org/1999/xhtml" xmlns:w="urn:schemas-microsoft-com:office:word">
      <head><title>Your receipt from ExampleCo #1001-2345</title></head>
      <body>
        <div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${preheader}</div>
        <table class="st-Background" bgcolor="#151515" width="100%">
          <tr><td>
            <table class="st-Wrapper" width="480" bgcolor="#1a1a1a" align="center">
              <tr><td>
                <table width="480">
                  <tr><td>ExampleCo</td></tr>
                  <tr><td>Receipt from ExampleCo</td></tr>
                  <tr><td>$42.00</td></tr>
                  <tr><td>Paid on January 2, 2026 with Mastercard - 4242</td></tr>
                </table>
                <table width="480">
                  <tr><td>Receipt #1001-2345</td></tr>
                  <tr><td>Cloud credits · Qty 10 · $4.00 each</td></tr>
                  <tr><td>Total $42.00</td></tr>
                </table>
                <table width="480">
                  <tr><td><a href="https://pay.example.test/receipt/1001-2345">Download receipt</a></td></tr>
                </table>
              </td></tr>
            </table>
          </td></tr>
        </table>
      </body>
    </html>
  `;
  const message = {
    id: "designed-receipt",
    from: "invoice+statements@pay.example.test",
    body: "Receipt from ExampleCo $42.00 Paid on January 2, 2026 Receipt #1001-2345",
    htmlBody: html,
    rawHtmlBody: html,
  } as Message;
  assert.equal(
    isRichLayoutEmail(html, { subject: "Your receipt from ExampleCo #1001-2345", plainBody: message.body, from: message.from }),
    true,
  );
  assert.equal(messageUsesRichPreview(message, "Your receipt from ExampleCo #1001-2345"), true);
  const bubble = messageBubbleHtml(message, { hideSignature: true, senderName: "ExampleCo" });
  assert.match(bubble, /Receipt from ExampleCo/);
  assert.match(bubble, /\$42\.00/);
  assert.doesNotMatch(bubble, /\u034F/);
  assert.doesNotMatch(bubble, /\u00AD{4,}/);
});

test("a designed account notice with a footer unsubscribe stays a rich HTML card", () => {
  const html = `
    <html xmlns="http://www.w3.org/1999/xhtml">
      <body>
        <div style="display:none;max-height:0;overflow:hidden">${"Complete these requirements" + "\u034F".repeat(20)}</div>
        <table class="st-Background" bgcolor="#f6f9fc" width="100%">
          <tr><td class="st-Spacer" height="24">&nbsp;</td></tr>
          <tr><td>
            <table class="st-Wrapper" width="600" bgcolor="#ffffff" align="center">
              <tr><td>
                <table width="600">
                  <tr><td><img src="https://cdn.example.test/mark.png" alt="Example" width="70" height="29"></td></tr>
                  <tr><td>Hello,</td></tr>
                  <tr><td>To avoid restrictions to Example Parking LLC, these requirements must be completed before they’re due.</td></tr>
                  <tr><td><a href="https://dashboard.example.test/accounts/acct_example">View account</a></td></tr>
                </table>
                <table width="600" bgcolor="#f6f9fc">
                  <tr><td>
                    <table width="560">
                      <tr><td>Provide proof of bank account ownership</td></tr>
                      <tr><td>Update the account and upload a verification document.</td></tr>
                      <tr><td>Due January 6, 2027</td></tr>
                    </table>
                  </td></tr>
                </table>
                <table width="600">
                  <tr><td>Thanks,</td></tr>
                  <tr><td>The Example team</td></tr>
                  <tr><td>This email relates to your Example account.</td></tr>
                  <tr><td>Account ID: acct_example</td></tr>
                  <tr><td>You’re subscribed to connected account alerts. <a href="https://example.test/unsub">unsubscribe</a></td></tr>
                </table>
              </td></tr>
            </table>
          </td></tr>
        </table>
      </body>
    </html>
  `;
  const footer =
    "You’re subscribed to connected account alerts. Manage your communication preferences or unsubscribe.";
  const message = {
    id: "account-restriction",
    from: "notifications@pay.example.test",
    // Runtime body can still hold the footer: clipMime peels it into signatureBody,
    // but htmlToText(rawHtml) repeats the same unsubscribe. Counting both used to flatten the card.
    body: `Hello, To avoid restrictions to Example Parking LLC, these requirements must be completed before they’re due. View account\n${footer}`,
    htmlBody: html,
    rawHtmlBody: html,
  } as Message;
  const hints = {
    hideSignature: true,
    senderName: "Example",
    knownSignature: "Thanks,\nThe Example team\nThis email relates to your Example account.\nAccount ID: acct_example",
  };
  const subject = "Example Parking LLC will be restricted soon";
  assert.equal(isRichLayoutEmail(html, { subject, plainBody: message.body, from: message.from }), true);
  assert.equal(messageUsesRichPreview(message, subject), true);
  const original = emailHtmlForRawDocument(html);
  assert.match(original, /<table/i);
  assert.match(original, /st-Wrapper/);
  assert.match(original, /bgcolor="#ffffff"/i);
  assert.match(original, /To avoid restrictions/);
  const bubble = messageBubbleHtml(message, hints);
  assert.match(bubble, /To avoid restrictions/);
  assert.match(bubble, /View account/);
  assert.match(bubble, /Provide proof of bank account ownership/);
  assert.doesNotMatch(bubble, /unsubscribe/i);
  assert.doesNotMatch(bubble, /\u034F/);
});

test("a Gmail reply with a signature logo stays a chat bubble, not a designed card", () => {
  const html = [
    "<div dir=\"auto\">Yes, if Alex can double check. Tandem is pre capture.</div>",
    "<div dir=\"auto\"><br></div>",
    "<div dir=\"auto\">Booth is post capture</div>",
    '<div data-smartmail="gmail_signature">',
    '<div><a href="https://meetings.example.test/alex">Book Meeting w/Alex</a></div>',
    '<img src="https://cdn.example.test/Email%20Signature%20Assets/Long%20Logo%20Dark.png" width="200" height="200">',
    "Alex Rivera, CPP PECP",
    "<div>Example Parking | VP of Sales<div>(m) 555-010-0260</div>",
    '<div>(e) <a href="mailto:alex@exampleparking.test">alex@exampleparking.test</a></div></div>',
    '<img src="https://cdn.example.test/badge.jpg">',
    "</div>",
    '<div class="gmail_quote gmail_quote_container">',
    '<div class="gmail_attr">On Sun, Dec 20, 2026, 13:17 Sam Ortiz &lt;<a href="mailto:sam@exampleparking.test">sam@exampleparking.test</a>&gt; wrote:<br></div>',
    '<blockquote class="gmail_quote">I think that\'s pretty solid.</blockquote>',
    "</div>",
  ].join("");
  const message = {
    id: "gmail-sig-reply",
    from: "alex@exampleparking.test",
    fromName: "Alex Rivera",
    body: "Yes, if Alex can double check. Tandem is pre capture.\n\nBooth is post capture",
    htmlBody: html,
    rawHtmlBody: html,
  } as Message;
  const subject = "Scope and pricing – Internal Review";
  assert.equal(isRichLayoutEmail(html, { subject, plainBody: message.body, from: message.from }), false);
  assert.equal(messageUsesRichPreview(message, subject), false);
  const bubble = messageBubbleHtml(message, { hideSignature: true, senderName: "Alex Rivera", knownSignature: "Thanks,\nAlex" });
  assert.match(bubble, /Tandem is pre capture/);
  assert.match(bubble, /Booth is post capture/);
  assert.doesNotMatch(bubble, /Book Meeting/);
  assert.doesNotMatch(bubble, /<img/i);
  assert.doesNotMatch(bubble, /pretty solid/);
});

test("an image-heavy gift card from a reward mailbox stays a rich HTML card", () => {
  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office">
      <body style="background:#f2f8ff">
        <table role="presentation" width="100%" style="background:#f2f8ff">
          <tr><td style="padding:40px 0">
            <table role="presentation" width="600" align="center" bgcolor="#ffffff">
              <tr><td align="center" style="padding:20px 80px 40px">
                <img alt="Cafe logo" src="https://cdn.example.test/product_images/CARD01/card" width="150" height="150" style="border-radius:16px">
                <p>Your $100.00 USD</p>
                <p>Cafe gift card has arrived</p>
                <a href="https://rewards.example.test/view"><img src="https://cdn.example.test/view-card.png" alt="View Gift Card" width="220" height="44"></a>
              </td></tr>
            </table>
          </td></tr>
        </table>
      </body>
    </html>
  `;
  const message = {
    id: "gift-card-arrived",
    from: "rewards@reward.gifts.test",
    body: "Your $100.00 USD Cafe gift card has arrived. View Gift Card.",
    htmlBody: html,
    rawHtmlBody: html,
  } as Message;
  const subject = "Your $100.00 USD Cafe card has arrived";
  assert.equal(isRichLayoutEmail(html, { subject, plainBody: message.body, from: message.from }), true);
  assert.equal(messageUsesRichPreview(message, subject), true);
});

test("an image-only gift poster still uses the original HTML as the card", () => {
  const html = `
    <html>
      <body>
        <table role="presentation" width="600" align="center">
          <tr><td align="center" style="padding:40px">
            <img alt="Cafe logo" src="https://cdn.example.test/product_images/CARD01/card" width="150" height="150">
            <a href="https://rewards.example.test/view"><img src="https://cdn.example.test/view-card.png" alt="View Gift Card" width="220" height="44"></a>
          </td></tr>
        </table>
      </body>
    </html>
  `;
  const message = {
    id: "gift-card-images-only",
    from: "rewards@reward.gifts.test",
    body: "Your $100.00 USD Cafe gift card has arrived. View Gift Card.",
    htmlBody: html,
    rawHtmlBody: html,
  } as Message;
  const subject = "Your $100.00 USD Cafe card has arrived";
  assert.equal(isRichLayoutEmail(html, { subject, plainBody: message.body, from: message.from }), true);
  assert.equal(messageUsesRichPreview(message, subject), true);
});

test("a completed signing letter from a product mailbox stays a rich HTML card", () => {
  const html = `
    <body>
      <table role="presentation" width="640" align="center">
        <tr><td align="center" style="background-color:#125c86;padding:28px">
          <img src="https://cdn.example.test/check.png" width="48" height="48" alt="">
          <h1 style="color:#ffffff">Your document has been completed</h1>
          <a href="https://sign.example.test/view" style="color:#ffffff">View Completed Documents</a>
        </td></tr>
        <tr><td style="padding:24px">
          <p>All parties have completed Example Engagement Form (4401).</p>
        </td></tr>
      </table>
    </body>
  `;
  const message = {
    id: "esign-complete",
    from: "dse_na3@esign-vendor.test",
    body: "Your document has been completed. View Completed Documents.",
    htmlBody: html,
    rawHtmlBody: html,
  } as Message;
  const subject = "Completed: Please sign: Example Engagement Form (4401)";
  assert.equal(isRichLayoutEmail(html, { subject, plainBody: message.body, from: message.from }), true);
  assert.equal(messageUsesRichPreview(message, subject), true);
});

test("a Christmas payout letter from a reward mailbox keeps its designed HTML", () => {
  const html = `
    <body>
      <table role="presentation" width="600" align="center" bgcolor="#ffffff">
        <tr><td style="padding:32px">
          <p>Merry Christmas! Thank you for all your hard work this year.</p>
          <table role="presentation"><tr><td style="background:#111;color:#fff;padding:12px 24px">
            <a href="https://rewards.example.test/redeem" style="color:#fff">Redeem $100.00 USD</a>
          </td></tr></table>
          <p>Payout expiration: March 12, 2028</p>
        </td></tr>
      </table>
    </body>
  `;
  const message = {
    id: "holiday-payout",
    from: "rewards@reward.gifts.test",
    body: "Merry Christmas! Redeem $100.00 USD. Payout expiration: March 12, 2028",
    htmlBody: html,
    rawHtmlBody: html,
  } as Message;
  const subject = "A Christmas gift from Example Co $100.00 USD!";
  assert.equal(isRichLayoutEmail(html, { subject, plainBody: message.body, from: message.from }), true);
  assert.equal(messageUsesRichPreview(message, subject), true);
  assert.match(messageBubbleHtml(message), /Redeem \$100\.00 USD/);
});

function wordFromHeader(from: string, email: string, sent: string, to: string, subject: string): string {
  return [
    '<div style="border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0in 0in 0in">',
    '<p class="MsoNormal"><b><span>From:</span></b><span>',
    ` ${from} &lt;<a href="mailto:${email}">${email}</a>&gt;<br>`,
    `<b>Sent:</b> ${sent}<br>`,
    `<b>To:</b> ${to}<br>`,
    `<b>Subject:</b> ${subject}</span></p>`,
    "</div>",
  ].join("");
}

test("a Word forward keeps the opening paragraphs and peels the nested card", () => {
  const nestedCard = [
    "<p>Best,</p>",
    '<table class="MsoNormalTable" border="0" cellspacing="0" cellpadding="0">',
    "<tr><td>",
    '<table class="MsoNormalTable" border="0"><tr><td>',
    '<table class="MsoNormalTable" border="0"><tr>',
    "<td><p><b>Maya&nbsp;Chen</b></p></td>",
    '<td><p><b><span style="font-size:1.0pt;color:white">\u200b</span></b></p></td>',
    "</tr></table></td></tr>",
    "<tr><td><p><i>Estimator</i></p></td></tr>",
    "</table></td></tr>",
    "<tr><td><p>100 Harbor Blvd. Suite 400, Tampa, FL 33602</p></td></tr>",
    "<tr><td>",
    '<table class="MsoNormalTable" border="0"><tr>',
    '<td><p><b>t</b> <a href="tel:555-010-4690">555-010-4690</a></p></td>',
    '<td><p><b>c</b> <a href="tel:555-010-1155">555-010-1155</a></p></td>',
    "</tr></table></td></tr>",
    '<tr><td><p><a href="http://www.harborline.test">www.harborline.test</a></p></td></tr>',
    "</table>",
  ].join("");
  const raw = [
    "<p>Jordan – Following up on the exhibit.</p>",
    wordFromHeader(
      "Jordan Lee",
      "jordan@exampleparking.test",
      "Wednesday, December 9, 2026 2:17 PM",
      "Maya Chen",
      "FW: Exhibit A Review",
    ),
    "<p>Please see attached and below.</p>",
    wordFromHeader(
      "Maya Chen",
      "maya@harborline.test",
      "Wednesday, November 18, 2026 3:09 PM",
      "Jordan Lee &lt;jordan@exampleparking.test&gt;",
      "Exhibit A Review",
    ),
    '<table class="MsoNormalTable" border="0"><tr><td>',
    "<p><b>CAUTION:</b> This email originated from outside of the organization. Do not click links or open attachments unless you recognize the sender.</p>",
    "</td></tr></table>",
    "<p>Good afternoon Jordan,</p>",
    "<p>I tried giving you a call earlier but could not reach you. I have reviewed the proposal and wanted to follow up on a few items.</p>",
    "<p>First, could you provide an update on the prequalification process?</p>",
    "<p>Additionally, I noticed that line items 26, 27, and 30 were marked as excluded in your Exhibit A. I would like to better understand the reasoning behind these exclusions, as these items may carry additional costs and appear necessary for a complete installation per the drawings.</p>",
    nestedCard,
  ].join("");
  const notes = parseForwardedThread(raw);
  assert.ok(notes.length >= 1);
  const maya = notes.find((note) => note.name === "Maya Chen");
  assert.ok(maya);
  assert.match(maya?.html ?? "", /Good afternoon Jordan/);
  assert.match(maya?.html ?? "", /tried giving you a call/);
  assert.match(maya?.html ?? "", /prequalification process/);
  assert.match(maya?.html ?? "", /line items 26, 27, and 30/);
  assert.doesNotMatch(maya?.html ?? "", /Best,/);
  assert.doesNotMatch(maya?.html ?? "", /Estimator/);
  assert.doesNotMatch(maya?.html ?? "", /555-010-4690/);
  assert.doesNotMatch(maya?.html ?? "", /harborline\.test/);
  assert.doesNotMatch(maya?.html ?? "", /CAUTION:/);
  assert.doesNotMatch(maya?.html ?? "", /\bSent:/);
});

test("a cloud budget notification keeps its forecast table in the bubble", () => {
  const html = `
    <html>
      <body>
        <table style="width:100%; font-family: Helvetica, Arial,sans-serif;">
          <tr>
            <td align="right">
              <img height="35" src="https://cdn.example.test/cloud-logo.png" alt="cloudlogo">
            </td>
          </tr>
        </table>
        <table style="width:100%; font-family: Helvetica, Arial,sans-serif;">
          <tr>
            <td>Cloud Budget Notification</td>
            <td align="right">January 01, 2027</td>
          </tr>
          <tr><td>Account: <i>000000000000</i></td></tr>
          <tr><td>Budget Name: <i>Example Monthly Cost Budget</i></td></tr>
        </table>
        <table style="width:100%; font-family: Helvetica, Arial,sans-serif;">
          <tr>
            <td>You requested that we alert you when the <b>forecasted cost</b> associated with your <i>Example Monthly Cost Budget</i> budget <b>exceeds $1,000.00</b> for the current month. The month <b>forecasted cost</b> associated with this budget is <b>$2,000.00</b>.</td>
          </tr>
        </table>
        <table style="border-collapse: collapse; width:100%; max-width: 800px; font-family: Helvetica, Arial,sans-serif;">
          <tr align="left" bgcolor="#CCCCCC">
            <td style="border: 1px solid #CCCCCC; padding:5px 10px;">Budget Name</td>
            <td style="border: 1px solid #CCCCCC; padding:5px 10px;">Budget Type</td>
            <td style="border: 1px solid #CCCCCC; padding:5px 10px;">Budgeted Amount</td>
            <td style="border: 1px solid #CCCCCC; padding:5px 10px;">Alert Type</td>
            <td style="border: 1px solid #CCCCCC; padding:5px 10px;">Alert Threshold</td>
            <td style="border: 1px solid #CCCCCC; padding:5px 10px;">FORECASTED Amount</td>
          </tr>
          <tr align="left">
            <td style="border: 1px solid #CCCCCC; padding:10px;">Example Monthly Cost Budget</td>
            <td style="border: 1px solid #CCCCCC; padding:10px;">Cost</td>
            <td style="border: 1px solid #CCCCCC; padding:10px;">$1,000.00</td>
            <td style="border: 1px solid #CCCCCC; padding:10px;">FORECASTED</td>
            <td style="border: 1px solid #CCCCCC; padding:10px;">&gt; $1,000.00</td>
            <td style="border: 1px solid #CCCCCC; padding:10px;">$2,000.00</td>
          </tr>
        </table>
        <p>This message was produced and distributed by Example Cloud, Inc. Example Cloud will not be bound by any term which is submitted in any order, receipt, acceptance, confirmation, correspondence or otherwise.</p>
      </body>
    </html>
  `;
  const message = {
    id: "budget-alert",
    from: "budgets@costalerts.example.test",
    body: "Cloud Budget Notification. Forecasted cost exceeds $1,000.00. Forecasted amount $2,000.00.",
    htmlBody: html,
    rawHtmlBody: html,
  } as Message;
  const subject = "Cloud Budgets: Account 000000000000 has a budget exceeding your alert threshold";
  const bubble = messageBubbleHtml(message, { hideSignature: true, senderName: "budgets" });
  assert.match(bubble, /Example Monthly Cost Budget/);
  assert.match(bubble, /z8l-grid/);
  assert.match(bubble, /FORECASTED Amount/);
  assert.equal(messageUsesRichPreview(message, subject), false);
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
