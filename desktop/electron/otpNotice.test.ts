import assert from "node:assert/strict";
import test from "node:test";
import { isOtpCode, otpCodeForThread, otpCodeInNotice, otpCopiedBody } from "./otpNotice.js";

test("a code next to a sign-in word is kept", () => {
  assert.equal(otpCodeInNotice("Your verification code is 482913"), "482913");
  assert.equal(otpCodeInNotice("123456 is your Apple ID code"), "123456");
  assert.equal(otpCodeInNotice("Login", "Use 482 193 to verify your login code"), "482193");
  assert.equal(otpCodeInNotice("G-482913 is your Google verification code"), "482913");
  assert.equal(otpCodeInNotice("Your one-time password is AB12CD"), "AB12CD");
  assert.equal(otpCopiedBody("482913"), "482913 has been copied!");
});

test("mailbox sign-in shapes are kept", () => {
  assert.equal(
    otpCodeInNotice("OTP for Status Page Access", "Please use the following code as OTP to access the Status Page: 92534382"),
    "92534382",
  );
  assert.equal(otpCodeInNotice("Your Vercel security code: 292051", "Use this code: 292051"), "292051");
  assert.equal(otpCodeInNotice("013422 is your X verification code", "Please enter this verification code on X when prompted 013422"), "013422");
  assert.equal(
    otpCodeInNotice("Your verification code", "please use the code below to verify your email address. 772328"),
    "772328",
  );
});

test("a phone, a short-code ticket, and a meeting passcode are left alone", () => {
  assert.equal(otpCodeInNotice("Join by phone (US) +1 424-286-0802 PIN: 643205961"), null);
  assert.equal(otpCodeInNotice("Request# 28654688 | Short Code Application Feedback"), null);
  assert.equal(otpCodeInNotice("Microsoft Teams meeting Passcode: pP3pB2kZ"), null);
});

test("a network reason code is left alone", () => {
  assert.equal(
    otpCodeInNotice("You have accepted a $24.62 USD dispute", "Network reason code 4837"),
    null,
  );
  // Bare "code" is not sign-in context (door/gate/confirmation codes).
  assert.equal(otpCodeInNotice("Your code is 4837"), null);
});

test("a campaign SID, error number, and CTA verification note are not copy codes", () => {
  assert.equal(
    otpCodeInNotice(
      "Action required: campaign CM00000000000000000000000000000000 was rejected",
      [
        "Account SID: AC00000000000000000000000000000000",
        "Campaign SID: CM00000000000000000000000000000000",
        "Submitted: 2025-11-03T14:17:42.008Z",
        "CTA Verification Issue: We were unable to verify your Call-to-Action.",
        "Error 39901",
        "Message flow (message_flow) must describe every way people sign up.",
      ].join("\n"),
    ),
    null,
  );
});

test("a document access hex and a campaign timestamp are not copy codes", () => {
  assert.equal(
    otpCodeInNotice(
      "Completed: Please sign the engagement form",
      "Visit the portal, click Access Documents, and enter the security code:\n 0123456789ABCDEF0123456789ABCDEF0",
    ),
    null,
  );
  assert.equal(
    otpCodeInNotice(
      "Action required: campaign was rejected",
      "Submitted: 2025-11-03T14:17:42.008Z\n\nCTA Verification Issue: We were unable to verify your Call-to-Action.\nError 39901",
    ),
    null,
  );
});

test("an order number, a zip, and a year are left alone", () => {
  assert.equal(otpCodeInNotice("Order 482913 has shipped"), null);
  assert.equal(otpCodeInNotice("The zip code is 84101"), null);
  assert.equal(otpCodeInNotice("The area code is 80155"), null);
  assert.equal(otpCodeInNotice("Your code changed in 2024"), null);
  assert.equal(otpCodeInNotice("Hello from the lab"), null);
  assert.equal(isOtpCode("482913"), true);
  assert.equal(isOtpCode("2024"), false);
  assert.equal(isOtpCode("hello"), false);
});

test("non-sign-in codes are left alone", () => {
  assert.equal(otpCodeInNotice("Your door code is 4821"), null);
  assert.equal(otpCodeInNotice("Gate code: 884120"), null);
  assert.equal(otpCodeInNotice("Access code 482193 for the building"), null);
  assert.equal(otpCodeInNotice("Hotel confirmation code 123456"), null);
  assert.equal(otpCodeInNotice("Your pickup code is 771204"), null);
  assert.equal(otpCodeInNotice("Locker code: 902104"), null);
  assert.equal(otpCodeInNotice("Your code for the meeting is 884120"), null);
  assert.equal(otpCodeInNotice("Use promo code SAVE20"), null);
});

test("sign-in context still matches without the word code", () => {
  assert.equal(otpCodeInNotice("482913 is your verification number"), "482913");
  assert.equal(otpCodeInNotice("Enter this code to sign in: 482913"), "482913");
  assert.equal(otpCodeInNotice("Your temporary password is 482913"), "482913");
  assert.equal(otpCodeInNotice("Confirm your identity with 482913"), "482913");
});

test("thread code comes from the newest message only", () => {
  const code = { body: "Your verification code is 482913" };
  const human = { body: "Thanks, see you at lunch" };
  assert.equal(otpCodeForThread("Code", [code]), "482913");
  // A human reply after the code: the old code must not copy/archive.
  assert.equal(otpCodeForThread("Code", [code, human]), null);
  // The user's own reply also ends it; a draft does not.
  assert.equal(otpCodeForThread("Code", [code, { body: "ok", fromSelf: true }]), null);
  assert.equal(otpCodeForThread("Code", [code, { body: "draft", isDraft: true }]), "482913");
  assert.equal(otpCodeForThread("Code", [human, code]), "482913");
});
