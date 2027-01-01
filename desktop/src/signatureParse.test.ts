import assert from "node:assert/strict";
import test from "node:test";
import {
  cutSignatureText,
  parseProfile,
  peelHtmlSignature,
  peelPlainSignature,
  promoteAltText,
  signatureScore,
} from "../electron/signatureParse.ts";

const ella = { senderName: "Ella Steinhilber", senderEmail: "ellas@volitioncapital.com" };

test("a lone street line stays in the message", () => {
  const peeled = peelPlainSignature("Can you send the deck tomorrow morning?\nMeet at 12 Main St", ella);
  assert.equal(peeled.signature, "");
  assert.match(peeled.body, /12 Main St/);
});

test("a closing and a full name peel", () => {
  const peeled = peelPlainSignature("Sounds good.\nThanks,\nElla Steinhilber", ella);
  assert.match(peeled.signature, /Ella Steinhilber/);
  assert.match(peeled.body, /Sounds good/);
  assert.equal(signatureScore("Thanks,\nElla Steinhilber", ella.senderName, ella.senderEmail).pass, true);
});

test("a lone thanks is a sign-off in the letter, not a signature", () => {
  const peeled = peelPlainSignature("Sounds great. We will order the two gates.\n\nThanks!", ella);
  assert.equal(peeled.signature, "");
  assert.match(peeled.body, /Thanks!/);
  assert.equal(signatureScore("Thanks!", ella.senderName, ella.senderEmail).pass, false);
});

test("a long signature after an early -- peels when the tail scores", () => {
  const body = ["Here is the note with enough text.", "Second line of the note.", "Third line of the note.", "--"];
  const signature = ["Ella Steinhilber", "Partner", "ellas@volitioncapital.com", "(617) 555-0100", "12 Main St, Boston, MA 02110", "Volition Capital", "Boston", "More office detail", "Even more office detail"];
  const peeled = peelPlainSignature([...body, ...signature].join("\n"), ella);
  assert.match(peeled.signature, /555-0100/);
  assert.doesNotMatch(peeled.body, /555-0100/);
});

test("a saved signature pulls a new title and leaves a postscript", () => {
  const known = "Ella Steinhilber\nellas@volitioncapital.com\n(617) 555-0100";
  const text = [
    "See you Monday.",
    "Thanks,",
    "Director",
    "Ella Steinhilber",
    "ellas@volitioncapital.com",
    "(617) 555-0100",
    "",
    "P.S. I attached the model.",
  ].join("\n");
  const peeled = peelPlainSignature(text, { ...ella, knownSignature: known });
  assert.match(peeled.signature, /Director/);
  assert.match(peeled.signature, /555-0100/);
  assert.match(peeled.body, /See you Monday/);
  assert.match(peeled.body, /attached the model/);
  assert.doesNotMatch(peeled.signature, /attached the model/);
});

test("a review notice with a hidden preheader stays in the message", () => {
  const html = [
    '<div style="display:none;max-height:0;overflow:hidden;">No action needed — this sends automatically at 5:44 PM MT (in 1 hour).</div>',
    '<table role="presentation"><tr><td>Review Window</td></tr>',
    "<tr><td>No action needed</td></tr>",
    "<tr><td>Hey Bob, a question about citations.</td></tr>",
    '<tr><td><a href="mailto:bwebster@parkpliant.com">bwebster@parkpliant.com</a></td></tr></table>',
  ].join("");
  const peeled = peelHtmlSignature(html, { senderName: "Cayson Howard", senderEmail: "cayson@spotparking.com" });
  assert.equal(peeled.signature, "");
  assert.match(peeled.visible, /Hey Bob/);
  assert.match(peeled.visible, /Review Window/);
});

test("a contact table with mailto and tel peels", () => {
  const html = [
    "<div>See you then, thanks for the time.</div>",
    "<table><tr><td>Ella Steinhilber</td></tr>",
    '<tr><td><a href="mailto:ellas@volitioncapital.com">ellas@volitioncapital.com</a></td></tr>',
    '<tr><td><a href="tel:+16175550100">(617) 555-0100</a></td></tr></table>',
  ].join("");
  const peeled = peelHtmlSignature(html, ella);
  assert.match(peeled.signature, /tel:/);
  assert.doesNotMatch(peeled.visible, /555-0100/);
});

test("an exact signature hides only the lines that remain saved", () => {
  const html = [
    "<div>Enjoy the holidays.</div>",
    "<div>Best,</div>",
    '<div class="gmail_signature"><div>Tiara Morales</div><div>Meet with me!</div></div>',
  ].join("");
  const peeled = peelHtmlSignature(html, { exactSignature: true, knownSignature: "Tiara Morales" });
  assert.match(peeled.visible, /Enjoy the holidays/);
  assert.match(peeled.visible, /Best,/);
  assert.match(peeled.visible, /Meet with me!/);
  assert.doesNotMatch(peeled.visible, /Tiara Morales/);
});

test("cutSignatureText removes the highlighted slice", () => {
  const source = "Best,\nTiara Morales\nMeet with me!";
  assert.equal(cutSignatureText(source, source.indexOf("Meet"), source.indexOf("Meet") + "Meet with me!".length), "Best,\nTiara Morales");
});

test("blank lines do not split a contact card", () => {
  const text = ["See you then.", "", "Ella Steinhilber", "", "Partner", "", "ellas@volitioncapital.com", "", "(617) 555-0100"].join("\n");
  const peeled = peelPlainSignature(text, ella);
  assert.match(peeled.signature, /Ella Steinhilber/);
  assert.match(peeled.signature, /Partner/);
  assert.match(peeled.signature, /555-0100/);
  assert.doesNotMatch(peeled.signature, /See you then/);
});

test("a postscript stays in the message", () => {
  const text = ["Down to chat?", "Renat Gabitov", "Founder, CEO @ Represent", "600 Congress Ave, Austin, TX 78701", "P.S. Watch this."].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "Renat Gabitov", senderEmail: "renat@reachrepresentstudio.com" });
  assert.match(peeled.body, /Down to chat/);
  assert.match(peeled.body, /P\.S\. Watch this/);
  assert.match(peeled.signature, /Renat Gabitov/);
  assert.doesNotMatch(peeled.signature, /P\.S\./);
});

test("stripe help links stay above the team sign-off", () => {
  const text = [
    "Learn more about disputes and how to prevent them by reviewing our docs and other support resources:",
    "How to prevent disputes",
    "Lifecycle of a dispute",
    "Common dispute questions",
    "If you think you've received this email in error, please contact us.",
    "— The Stripe team",
    "This email relates to your Spot Parking Stripe account.",
    "Account ID: acct_1Rjk3EK7Lss89Bwm",
  ].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "Stripe", senderEmail: "notifications@stripe.com" });
  assert.match(peeled.body, /How to prevent disputes/);
  assert.match(peeled.body, /Lifecycle of a dispute/);
  assert.match(peeled.body, /Common dispute questions/);
  assert.match(peeled.signature, /The Stripe team/);
  assert.doesNotMatch(peeled.signature, /How to prevent/);
});

test("a copyright and a street without a person stay in the message", () => {
  const text = ["See more notes in the app.", "© 2026 Substack Inc.", "548 Market Street PMB 72296, San Francisco, CA 94104", "Unsubscribe"].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "Substack", senderEmail: "no-reply@substack.com" });
  assert.equal(peeled.signature, "");
  assert.match(peeled.body, /Market Street/);
});

test("Best Regards peels the card and the confidentiality notice", () => {
  const text = [
    "Sorry for the late reply.",
    "Best Regards",
    "Dhari Al Zayed",
    "CEO",
    "Email: dhari@getpass.me",
    "The information contained in this communication is confidential.",
  ].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "Dhari", senderEmail: "dhari@getpass.me" });
  assert.match(peeled.body, /late reply/);
  assert.match(peeled.signature, /Best Regards/);
  assert.match(peeled.signature, /Dhari Al Zayed/);
  assert.match(peeled.signature, /confidential/);
});

test("a HubSpot signature block peels even when an opt-out footer follows", () => {
  const html = [
    "<div>Looking forward to helping you make the most of your SaaSworthy presence!</div>",
    '<div class="hs_signature"><div><p>Best,</p><p>Ron Holmes</p><p>Managing Growth Partnerships at SaaSworthy</p>',
    "<p>M: +1 (717) 400-6703</p><p>W: www.saasworthy.com</p></div></div>",
    "<div>--<br>Is this email not relevant to you? Click here</div>",
  ].join("");
  const peeled = peelHtmlSignature(html, { senderName: "Ron Holmes", senderEmail: "ron.holmes@saasworthy.com" });
  assert.match(peeled.signature, /Ron Holmes/);
  assert.match(peeled.signature, /400-6703/);
  assert.doesNotMatch(peeled.visible, /Ron Holmes/);
  assert.match(peeled.visible, /SaaSworthy presence/);
});

test("an Outreach signature block peels the contact card", () => {
  const html = [
    "<div>Would love to show you why we're the industry standard.</div>",
    "<div>All the best,</div><div>Jack</div>",
    '<div class="outreach-signature"><table class="signature-root"><tr><td>Jack Cooper</td></tr>',
    "<tr><td>Account Executive</td></tr><tr><td>jack.cooper@carta.com</td></tr>",
    "<tr><td>+1 650-900-3848</td></tr></table></div>",
  ].join("");
  const peeled = peelHtmlSignature(html, { senderName: "Jack Cooper", senderEmail: "jack.cooper@carta.com" });
  assert.match(peeled.signature, /Jack Cooper/);
  assert.match(peeled.signature, /650-900-3848/);
  assert.doesNotMatch(peeled.visible, /Account Executive/);
  assert.match(peeled.visible, /industry standard/);
});

test("a newsletter letter inside a layout table stays in the message", () => {
  const html = [
    "<div>Ocra Momentum Update</div>",
    '<table role="presentation"><tr><td>Hi Ryan, What a year it’s been! We are incredibly proud of what the team accomplished in 2026.</td></tr>',
    "<tr><td>Feel free to text me or reach out to <a href=\"mailto:ethan@getocra.com\">ethan@getocra.com</a>.</td></tr>",
    "<tr><td>Thanks,<br>Ethan</td></tr></table>",
  ].join("");
  const peeled = peelHtmlSignature(html, { senderName: "The Ocra Team", senderEmail: "info@getocra.com" });
  assert.equal(peeled.signature, "");
  assert.match(peeled.visible, /What a year/);
  assert.match(peeled.visible, /Thanks,/);
});

test("a webinar dial-in table stays in the message", () => {
  const html = [
    "<div>Thank you for registering for Get Started With HubSpot.</div>",
    '<table><tr><td>Join via audio</td></tr>',
    '<tr><td>US: <a href="tel:+16465588656,,92318052980#">+16465588656,,92318052980#</a> or <a href="tel:+16469313860,,92318052980#">+16469313860,,92318052980#</a></td></tr>',
    "<tr><td>Or, dial:</td></tr>",
    '<tr><td>US: +1 646 558 8656 or +1 646 931 3860 or +1 301 715 8592 or +1 305 224 1968</td></tr>',
    '<tr><td>+1 312 626 6799 or +1 253 215 8782 or +1 346 248 7799 or +1 360 209 5623</td></tr>',
    '<tr><td><a href="https://zoom.us/j/92318052980">zoom.us</a></td></tr></table>',
  ].join("");
  const peeled = peelHtmlSignature(html, { senderName: "HubSpot Academy Onboarding", senderEmail: "no-reply@zoom.us" });
  assert.equal(peeled.signature, "");
  assert.match(peeled.visible, /Join via audio/);
  assert.match(peeled.visible, /646 558 8656/);
});

test("a contact table peels without swallowing the newsletter under it", () => {
  const html = [
    "<div>Our 2026 in numbers: 3.2 million parking events.</div>",
    "<table><tr><td>Ian Dage</td></tr><tr><td>Director of Partnerships</td></tr>",
    '<tr><td><a href="mailto:ian@wayleadr.com">ian@wayleadr.com</a></td></tr>',
    '<tr><td><a href="tel:+19257658436">+1 925 765 8436</a></td></tr></table>',
    "<div>Each month, we share insights from across the parking industry.</div>",
  ].join("");
  const peeled = peelHtmlSignature(html, { senderName: "Ian Dage", senderEmail: "ian@wayleadr.com" });
  assert.match(peeled.signature, /925 765 8436/);
  assert.doesNotMatch(peeled.visible, /925 765 8436/);
  assert.match(peeled.visible, /share insights/);
});

test("a Wells Fargo card peels above the privacy footer", () => {
  const text = [
    "Wishing you a peaceful holiday season.",
    "Ryan C. Benson",
    "Executive Director | Technology Commercial Banking Group",
    "Wells Fargo | 299 South Main Street, 8th Floor | Salt Lake City, Utah 84111",
    "Phone: 801.698.7200 | Text: 801.657.8746 |",
    "ryan.benson@wellsfargo.com",
    "Commercial Banking for the Technology Industry – Wells Fargo Commercial Banking",
    "This email may contain an advertisement or solicitation. If you no longer wish to receive emails of this type, please reply with unsubscribe.",
    "MMB123456",
    "For the categories of personal data that Wells Fargo may collect and how we use it, see the Wells Fargo California Consumer Privacy Act Notice at Collection at",
    "https://www.wellsfargo.com/privacy-security/notice-of-data-collection/ .",
    "See additional Wells Fargo privacy notices at",
    "https://www.wellsfargo.com/privacy-security/.",
    "CBPD123",
  ].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "Benson, Ryan", senderEmail: "ryan.benson@wellsfargo.com" });
  assert.match(peeled.body, /peaceful holiday season/);
  assert.match(peeled.signature, /Ryan C. Benson/);
  assert.match(peeled.signature, /801.698.7200/);
  assert.doesNotMatch(peeled.body, /801.698.7200/);
});

test("a team sign-off peels when a postscript and an unsubscribe sit under it", () => {
  const text = [
    "Please verify your email address.",
    "Need help? Reply directly to this email, and our team will reach out to you.",
    "Best regards,",
    "Team SaaSworthy",
    "support@saasworthy.com",
    "P.S. Stay tuned for updates about marketing campaigns.",
    "-->",
    "@2026 SaaSworthy.com",
    "If you'd like to unsubscribe and stop receiving these emails click here.",
  ].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "Team SaaSworthy", senderEmail: "listing@saasworthy.com" });
  assert.match(peeled.body, /verify your email/);
  assert.match(peeled.body, /P\.S\. Stay tuned/);
  assert.match(peeled.body, /Need help\? Reply directly/);
  assert.match(peeled.signature, /Team SaaSworthy/);
  assert.doesNotMatch(peeled.signature, /P\.S\./);
  assert.doesNotMatch(peeled.signature, /Need help/);
});

test("a team sign-off peels when a request warning sits under it", () => {
  const text = [
    "Please verify your email address.",
    "Thanks!",
    "The TrustRadius Team",
    "If you did not make this request, please contact us by replying to this email.",
  ].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "support", senderEmail: "support@trustradius.com" });
  assert.match(peeled.body, /verify your email/);
  assert.match(peeled.signature, /TrustRadius Team/);
  assert.doesNotMatch(peeled.body, /TrustRadius Team/);
});

test("a Zendesk agent sign-off peels above the ticket footer", () => {
  const text = [
    "Please include the brand name in each message.",
    "Best regards,",
    "Ruben Castilla",
    "Twilio Support",
    "Did this solve your issue? You can set this ticket to solved by clicking the link below:",
    "This ticket is solved",
    "This email is a service from Twilio. Delivered by Zendesk.",
  ].join("\n");
  const peeled = peelPlainSignature(text, {
    senderName: "Ruben Castilla (Twilio Support)",
    senderEmail: "support@twilio.zendesk.com",
  });
  assert.match(peeled.body, /brand name/);
  assert.match(peeled.signature, /Ruben Castilla/);
  assert.doesNotMatch(peeled.body, /Ruben Castilla/);
});

test("a first name and a company peel without a closing", () => {
  const peeled = peelPlainSignature("Want me to send over the case studies?\n\nEphraim\nDorsia Labs", {
    senderName: "Ephraim Austin",
    senderEmail: "ephraim.austin@dispatch.pipelineconversation.com",
  });
  assert.match(peeled.body, /case studies/);
  assert.match(peeled.signature, /Ephraim/);
  assert.match(peeled.signature, /Dorsia Labs/);
  assert.doesNotMatch(peeled.body, /Dorsia Labs/);
});

test("a full name after the last sentence peels", () => {
  const peeled = peelPlainSignature(
    "Ryan, if we could bring you 5 parking operators at commercial properties who need parking management software, would you be interested? Michelle Moore",
    { senderName: "Michelle Moore", senderEmail: "michelle.moore@fastpaymentforge.co" },
  );
  assert.match(peeled.body, /interested\?/);
  assert.equal(peeled.signature, "Michelle Moore");
  assert.doesNotMatch(peeled.body, /Michelle Moore/);
});

test("an inline closing and a first name peel", () => {
  const peeled = peelPlainSignature('Just reply "yes." Best wishes, Adam', {
    senderName: "Adam Rosen",
    senderEmail: "adam.r@geteocbase.com",
  });
  assert.match(peeled.body, /reply "yes."/);
  assert.match(peeled.signature, /Best wishes, Adam/);
  assert.doesNotMatch(peeled.body, /Best wishes/);
});

test("a saved signature leaves a quoted reply line in the letter", () => {
  const peeled = peelPlainSignature(
    [
      "Hi there Ryan,",
      "",
      "Final note: we are glad to make a lifelike presenter. If you like it, it's $89.",
      "",
      'Just reply "yes."',
      "",
      "Best wishes,",
      "",
      "Adam Rosen",
      "Co-founder",
      "HomepageReel",
      "",
      "PS - Every reply to this email puts a bowl of food in a shelter dog's dish.",
    ].join("\n"),
    {
      senderName: "Adam Rosen",
      senderEmail: "adam.r@geteocbase.com",
      knownSignature: "Best wishes,\n\nAdam Rosen\nCo-founder\nHomepageReel",
    },
  );
  assert.match(peeled.body, /it's \$89/);
  assert.match(peeled.body, /Just reply "yes\."/);
  assert.match(peeled.body, /shelter dog/);
  assert.match(peeled.signature, /Best wishes/);
  assert.match(peeled.signature, /Adam Rosen/);
  assert.doesNotMatch(peeled.signature, /Just reply/);
});

test("a saved footer does not hide a different closing that the parser already knows", () => {
  const peeled = peelPlainSignature(
    [
      "Please verify your email address.",
      "",
      "Best regards,",
      "Team SaaSworthy",
      "support@saasworthy.com",
      "",
      "P.S. Stay tuned for updates.",
      "",
      "@2026 SaaSworthy.com",
      "If you'd like to unsubscribe and stop receiving these emails click here.",
    ].join("\n"),
    {
      senderName: "Team SaaSworthy",
      senderEmail: "listing@saasworthy.com",
      knownSignature: "Warm regards,\n\nTeam SaaSworthy\n\nsupport@saasworthy.com\n\n@2026 SaaSworthy.com",
    },
  );
  assert.match(peeled.body, /verify your email/);
  assert.match(peeled.body, /Stay tuned/);
  assert.match(peeled.signature, /Best regards/);
  assert.match(peeled.signature, /Team SaaSworthy/);
  assert.doesNotMatch(peeled.body, /Best regards/);
  assert.doesNotMatch(peeled.body, /Team SaaSworthy/);
});

test("a saved department name does not pull a later support sentence into the signature", () => {
  const peeled = peelPlainSignature(
    [
      "Hello Ryan,",
      "My name is Disha with Developer Support.",
      "We apologise for the delay in response.",
      "Hope you are doing well!",
      "We can't verify that you're associated with an Apple Developer Program membership.",
      "Please have the applicant contact us.",
      "Please have a program team member add you to the team or contact us.",
      "Thank you so much for contacting Developer Support. If you have additional questions related to this request, simply reply to this email.",
      "Have a great day!",
      "Best Regards,",
      "Disha",
      "Developer Support",
    ].join("\n"),
    {
      senderName: "Apple Support",
      senderEmail: "devprograms@apple.com",
      knownSignature:
        "You can also check phone support availability at our website if you want to speak with Developer Support directly.\nBest regards,\nJenny\nDeveloper Support",
    },
  );
  assert.match(peeled.body, /Thank you so much for contacting Developer Support/);
  assert.match(peeled.body, /Have a great day/);
  assert.match(peeled.signature, /Disha/);
  assert.doesNotMatch(peeled.signature, /Thank you so much/);
});

test("a saved signature ignores letter sentences that were stored with the card", () => {
  const peeled = peelPlainSignature(
    [
      "Welcome to Goodfirms.",
      "List Your Software",
      "Showcase your software to innovators and decision-makers looking for trusted solutions.",
      "If you need help or want tips to get started, our Help Center is always available.",
      "We're excited to have you with us and can't wait to see you grow on Goodfirms.",
      "Best Regards,",
      "The Goodfirms Team",
      "Goodfirms 304 S. Jones Blvd, Las Vegas, NV 89107",
    ].join("\n"),
    {
      senderName: "Goodfirms Team",
      senderEmail: "hello@goodfirms.com",
      knownSignature:
        "If you need help or want tips to get started, our Help Center is always available.\nWe're excited to have you with us and can't wait to see you grow on Goodfirms.\nBest Regards,\nThe Goodfirms Team",
    },
  );
  assert.match(peeled.body, /List Your Software/);
  assert.match(peeled.body, /Help Center is always available/);
  assert.match(peeled.body, /can't wait to see you grow/);
  assert.match(peeled.signature, /The Goodfirms Team/);
  assert.doesNotMatch(peeled.signature, /Help Center is always available/);
});

test("looking forward peels a name and a company", () => {
  const peeled = peelPlainSignature(
    "Just let me know if this could help.\n\nLooking forward,\n\nChloe Carter\nSlightEdge Advisory",
    { senderName: "Chloe Carter", senderEmail: "chloe@slightedgeworkingcap.co" },
  );
  assert.match(peeled.body, /could help/);
  assert.match(peeled.signature, /Looking forward/);
  assert.match(peeled.signature, /Chloe Carter/);
  assert.doesNotMatch(peeled.body, /Chloe Carter/);
});

test("cheers and a team name peel on one line", () => {
  const peeled = peelPlainSignature(
    "Should your team still need to register, simply reply to this message and we will provide the information.\n\nCheers, The Fintech Meetup Team",
    { senderName: "Fintech Meetup", senderEmail: "hey@teamfintechmeetup.com" },
  );
  assert.match(peeled.body, /still need to register/);
  assert.match(peeled.signature, /Fintech Meetup Team/);
  assert.doesNotMatch(peeled.body, /Fintech Meetup Team/);
});

test("an inline cheers and a full name peel", () => {
  const peeled = peelPlainSignature("Worth exploring this? Cheers, Michael Reynolds", {
    senderName: "Michael Reynolds",
    senderEmail: "michaelmreynolds@riverbendnetwork.com",
  });
  assert.match(peeled.body, /Worth exploring this\?/);
  assert.match(peeled.signature, /Michael Reynolds/);
  assert.doesNotMatch(peeled.body, /Michael Reynolds/);
});

test("kindly and a first name peel", () => {
  const peeled = peelPlainSignature("Worth a quick 15min talk?\n\nKindly, Modestas", {
    senderName: "Modestas Rutkauskas",
    senderEmail: "modestas@gopushops.net",
  });
  assert.match(peeled.body, /15min talk/);
  assert.match(peeled.signature, /Kindly, Modestas/);
  assert.doesNotMatch(peeled.body, /Modestas/);
});

test("camelCase contact labels peel a Gmail card", () => {
  const peeled = peelPlainSignature(
    [
      "Have a Merry Christmas!",
      "Cooper Young, PECPCRO",
      "Spot Parking",
      "mobilePhone 5099346720",
      "emailAddress cooper@spotparking.com",
      "website spotparking.com",
      "linkedin",
    ].join("\n"),
    { senderName: "Cooper Young", senderEmail: "cooper@spotparking.com" },
  );
  assert.match(peeled.body, /Merry Christmas/);
  assert.match(peeled.signature, /5099346720/);
  assert.doesNotMatch(peeled.body, /5099346720/);
});

test("a brand line and middot download rows peel with the copyright footer", () => {
  const peeled = peelPlainSignature(
    [
      "Questions? Contact us at support@x.ai.",
      "              ",
      "                SpaceXSI ",
      "              ",
      "              ",
      "                Download Cursor ·",
      "                Download Grok Bot ·",
      "                API Console ·",
      "                Docs",
      "              ",
      "                © 2026 SpaceX Super Intelligence LLC. ",
      "                800 W Cesar Chavez St., Austin, TX 78701, USA.",
    ].join("\n"),
    {
      senderName: "X Subscription",
      senderEmail: "noreply@x.ai",
      knownSignature: "SpaceXSI Team\n© 2026 SpaceX Super Intelligence LLC\n800 W Cesar Chavez St., Austin, TX 78701, USA",
    },
  );
  assert.match(peeled.body, /support@x\.ai/);
  assert.doesNotMatch(peeled.body, /SpaceXSI/);
  assert.doesNotMatch(peeled.body, /Download Cursor/);
  assert.match(peeled.signature, /SpaceXSI/);
  assert.match(peeled.signature, /Cesar Chavez/);
});

test("a sentence that mentions someone else's email is not a signature card", () => {
  const peeled = peelPlainSignature(
    [
      "Alex,",
      "Please look for that from my jlee@example.com email.",
      "Thank you,",
      "Jordan",
      "Example Arbitration Administrator",
    ].join("\n"),
    {
      senderName: "Jordan B",
      senderEmail: "jordan@example-arb.com",
      knownSignature: "Thank you,\nJordan Bagdon\nExample Arbitration Administrator",
    },
  );
  assert.match(peeled.body, /from my jlee@example\.com email/);
  assert.doesNotMatch(peeled.signature, /jlee@example\.com/);
  assert.match(peeled.signature, /Thank you/);
  assert.match(peeled.signature, /Jordan/);

  const wrapped = peelPlainSignature(
    [
      "Please look for that from my",
      "jlee@example.com email.",
      "Thank you,",
      "Jordan",
    ].join("\n"),
    { senderName: "Jordan B", senderEmail: "jordan@example-arb.com" },
  );
  assert.match(wrapped.body, /from my jlee@example\.com email/);
  assert.doesNotMatch(wrapped.signature, /jlee@example\.com/);
});

test("a field label above an email stays on its own signature line", () => {
  const peeled = peelPlainSignature(
    ["Sounds good.", "Thanks,", "Jordan", "Example Co", "emailAddress", "jordan@example.com"].join("\n"),
    { senderName: "Jordan B", senderEmail: "jordan@example.com" },
  );
  assert.match(peeled.signature, /emailAddress\njordan@example\.com/);
});

test("Acme Partners is a company, Suite 400 is an address, and both phones are kept", () => {
  const profile = parseProfile(
    ["Ella Steinhilber", "Acme Partners", "Suite 400", "Mobile: (617) 555-0100", "Office: (617) 555-0199"].join("\n"),
    "Ella Steinhilber",
    "ellas@volitioncapital.com",
  );
  assert.equal(profile.company, "Acme Partners");
  assert.equal(profile.title, "");
  assert.match(profile.address, /Suite 400/);
  assert.equal(profile.phone, "(617) 555-0100");
  assert.deepEqual(profile.phones, ["(617) 555-0100", "(617) 555-0199"]);
});

test("HubSpot contact icon alts are not promoted into signature text", () => {
  const html = '<img alt="mobilePhone"><img alt="emailAddress"><img alt="Acme Logo">';
  const promoted = promoteAltText(html);
  assert.doesNotMatch(promoted, /mobilePhone/);
  assert.doesNotMatch(promoted, /emailAddress/);
  assert.match(promoted, /Acme Logo/);
});

test("Word auto-generated image alts are not promoted into signature text", () => {
  const html =
    '<img alt="Logo, company name Description automatically generated"><img alt="A group of blue stars on a black background AI-generated content may be incorrect.">';
  const promoted = promoteAltText(html);
  assert.doesNotMatch(promoted, /automatically generated/i);
  assert.doesNotMatch(promoted, /AI-generated/i);
});

test("a trailing company-boast line peels with the card", () => {
  const text = [
    "Hi Jordan, thanks for the intro to the parking guide.",
    "Best,",
    "Sam Ortiz",
    "Founder",
    "Northline",
    "northline.test",
    "Northline is cited in 50,000+ AI answers on ChatGPT, Perplexity, and Google AI Overviews.",
  ].join("\n");
  const peeled = peelPlainSignature(text, { senderName: "Sam Ortiz", senderEmail: "sam@northline.test" });
  assert.match(peeled.body, /thanks for the intro/);
  assert.doesNotMatch(peeled.body, /cited in/);
  assert.match(peeled.signature, /Sam Ortiz/);
  assert.match(peeled.signature, /cited in 50,000\+ AI answers/);
});

test("Outlook Signature wrapping reply prose recovers the body and peels the card", () => {
  const html = [
    "<div>Hi Jordan,</div>",
    '<div id="Signature">',
    "<p>Thank you for confirming the audit window. We will proceed with the review next week and send the report when it is ready.</p>",
    '<table><tr><td><a href="mailto:sam@northline.test">sam@northline.test</a></td></tr>',
    "<tr><td>https://northline.test</td></tr></table>",
    "<p>Regards,</p>",
    "<p>Sam Ortiz</p>",
    "<p>Senior Auditor</p>",
    "</div>",
  ].join("");
  const peeled = peelHtmlSignature(html, { senderName: "Sam Ortiz", senderEmail: "sam@northline.test" });
  assert.match(peeled.visible, /Hi Jordan/);
  assert.match(peeled.visible, /Thank you for confirming the audit window/);
  assert.doesNotMatch(peeled.visible, /Senior Auditor/);
  assert.doesNotMatch(peeled.visible, /sam@northline\.test/);
  assert.match(peeled.signature, /Senior Auditor/);
  assert.match(peeled.signature, /mailto:sam@northline\.test/);
});

const outlookCard = { senderName: "Jordan Lee", senderEmail: "jlee@exampleparking.test" };

function outlookContactTable(body: string): string {
  return [
    `<p class="MsoNormal">${body}</p>`,
    '<p class="MsoNormal">Warm Regards,</p>',
    '<table class="MsoNormalTable" border="0" cellspacing="0" cellpadding="0">',
    "<tr>",
    "<td>",
    "<p><b>Jordan D. Lee</b></p>",
    "<p><b>Chief Financial Officer</b></p>",
    "<p>Example Parking &amp; Guest Services</p>",
    "<p>Corporate Office:</p>",
    "<p>100 Main St., Ste 250</p>",
    "<p>Tampa, Florida 33607</p>",
    "<p>Mobile: (555) 010-7376</p>",
    "<p>Office: (555) 010-5650</p>",
    '<p><a href="http://www.exampleparking.test/">www.ExampleParking.test</a></p>',
    '<p><a href="https://exampleparking.test/careers/">We’re Hiring - Visit our Careers Page</a></p>',
    "</td>",
    "<td>",
    '<img alt="Logo, company name Description automatically generated" width="207" height="146" src="https://cdn.example.test/logo.png">',
    "</td>",
    "</tr>",
    "</table>",
    "<p><b>Please experience our Video at: https://vimeo.com/123456789</b></p>",
    "<p><b>Offices: Tampa Bay Area, Chicago, Miami, Houston, Atlanta</b></p>",
    "<p>Please consider the environment before printing this email.</p>",
  ].join("");
}

test("an Outlook contact table with a website href peels without mailto or tel", () => {
  const peeled = peelHtmlSignature(outlookContactTable("6613"), outlookCard);
  assert.match(peeled.visible, /6613/);
  assert.doesNotMatch(peeled.visible, /Warm Regards/);
  assert.doesNotMatch(peeled.visible, /Chief Financial Officer/);
  assert.doesNotMatch(peeled.visible, /010-7376/);
  assert.match(peeled.signature, /Warm Regards/);
  assert.match(peeled.signature, /Chief Financial Officer/);
  assert.match(peeled.signature, /exampleparking\.test/);
});

test("an Outlook contact table keeps a company-name reply above the card", () => {
  const body = "Example Parking &amp; Guest Services LLC<br>12-345XXXX";
  const peeled = peelHtmlSignature(outlookContactTable(body), outlookCard);
  assert.match(peeled.visible, /Example Parking &amp; Guest Services LLC/);
  assert.match(peeled.visible, /12-345XXXX/);
  assert.doesNotMatch(peeled.visible, /Warm Regards/);
  assert.doesNotMatch(peeled.visible, /Chief Financial Officer/);
  assert.match(peeled.signature, /Jordan D\. Lee/);
});

function nestedOutlookCard(name: string): string {
  const [first = "Maya", last = "Chen"] = name.split(" ");
  return [
    "<p>Best,</p>",
    '<table class="MsoNormalTable" border="0" cellspacing="0" cellpadding="0">',
    "<tr><td>",
    '<table class="MsoNormalTable" border="0" cellspacing="0" cellpadding="0">',
    "<tr><td>",
    '<table class="MsoNormalTable" border="0" cellspacing="0" cellpadding="0"><tr>',
    `<td><p><b>${first}&nbsp;${last}</b></p></td>`,
    '<td><p><b><span style="font-size:1.0pt;color:white">\u200b</span></b></p></td>',
    "</tr></table>",
    "</td></tr>",
    "<tr><td><p><i>Estimator</i></p></td></tr>",
    "</table>",
    "</td></tr>",
    "<tr><td><p>100 Harbor Blvd. Suite 400, Tampa, FL 33602</p></td></tr>",
    "<tr><td>",
    '<table class="MsoNormalTable" border="0" cellspacing="0" cellpadding="0"><tr>',
    '<td><p><b>t</b> <a href="tel:555-010-4690">555-010-4690</a></p></td>',
    '<td><p><b>c</b> <a href="tel:555-010-1155">555-010-1155</a></p></td>',
    "</tr></table>",
    "</td></tr>",
    "<tr><td><p><i>Build Better Harbors</i></p></td></tr>",
    '<tr><td><p><a href="http://www.harborline.test">www.harborline.test</a></p></td></tr>',
    "</table>",
  ].join("");
}

test("a nested Outlook contact card peels as one block, including the sign-off", () => {
  const html = [
    "<p>Additionally, I noticed that line items 26, 27, and 30 were marked as excluded.</p>",
    "<p>I appreciate your time and assistance with this. Looking forward to your feedback!</p>",
    nestedOutlookCard("Maya Chen"),
  ].join("");
  const peeled = peelHtmlSignature(html, { senderName: "Maya Chen", senderEmail: "maya@harborline.test" });
  assert.match(peeled.visible, /line items 26, 27, and 30/);
  assert.match(peeled.visible, /Looking forward to your feedback/);
  assert.doesNotMatch(peeled.visible, /Best,/);
  assert.doesNotMatch(peeled.visible, /Maya/);
  assert.doesNotMatch(peeled.visible, /Estimator/);
  assert.doesNotMatch(peeled.visible, /555-010-4690/);
  assert.doesNotMatch(peeled.visible, /harborline\.test/);
  assert.match(peeled.signature, /Best,/);
  assert.match(peeled.signature, /Maya/);
  assert.match(peeled.signature, /Estimator/);
  assert.match(peeled.signature, /555-010-4690/);
});
