import assert from "node:assert/strict";
import test from "node:test";
import { isOtpCode, otpCodeInNotice, otpCopiedBody } from "./otpNotice.js";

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
  assert.equal(otpCodeInNotice("Your code is 4837"), "4837");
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
