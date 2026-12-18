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
