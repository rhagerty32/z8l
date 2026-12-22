import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPair, tokenProof } from "./crypto.js";
import { PairingOffer } from "./pairing.js";
import { accountHintFor, b64url, parseQrPayload, type HelloMessage } from "./protocol.js";

function helloFor(offer: PairingOffer, token = offer.token): HelloMessage {
  const ephemeral = generateKeyPair();
  const identity = generateKeyPair();
  return {
    t: "hello",
    v: 1,
    deviceId: "phone-1",
    deviceName: "Ryan's iPhone",
    ephemeralPub: b64url(ephemeral.pub),
    identityPub: b64url(identity.pub),
    tokenProof: tokenProof(token, ephemeral.pub, identity.pub),
  };
}

test("QR payload carries the contract fields and round-trips", () => {
  const offer = new PairingOffer(() => 1_000_000);
  const text = offer.qrPayload({
    deviceId: "mac-1",
    addresses: ["192.168.1.20:49152"],
    accountHint: accountHintFor("Ryan@Example.com"),
    deviceName: "Ryan's MacBook",
  });
  const parsed = parseQrPayload(text);
  assert.ok(parsed);
  assert.equal(parsed.v, 1);
  assert.equal(parsed.deviceId, "mac-1");
  assert.equal(parsed.publicKey, b64url(offer.ephemeral.pub));
  assert.equal(parsed.token, b64url(offer.token));
  assert.deepEqual(parsed.addresses, ["192.168.1.20:49152"]);
  assert.equal(parsed.accountHint.length, 16);
  assert.equal(parsed.expiresAt, 1_000_000 + 5 * 60_000);
  assert.equal(parseQrPayload("{}"), null);
  assert.equal(parseQrPayload("not json"), null);
});

test("account hint is case-insensitive and empty without an account", () => {
  assert.equal(accountHintFor("a@b.com"), accountHintFor(" A@B.COM "));
  assert.equal(accountHintFor(null), "");
  assert.equal(accountHintFor(""), "");
});

test("correct token proof verifies; wrong token is bad-token", () => {
  const offer = new PairingOffer();
  assert.deepEqual(offer.verifyHello(helloFor(offer)), { ok: true });
  const wrong = new PairingOffer();
  assert.deepEqual(offer.verifyHello(helloFor(offer, wrong.token)), {
    ok: false,
    code: "bad-token",
  });
});

test("expired offer rejects even a correct proof", () => {
  let now = 0;
  const offer = new PairingOffer(() => now);
  const hello = helloFor(offer);
  now = offer.expiresAt;
  assert.deepEqual(offer.verifyHello(hello), { ok: false, code: "expired" });
  assert.equal(offer.dead, true);
});

test("rate limit: five attempts kill the offer, even for the right proof", () => {
  const offer = new PairingOffer();
  const wrong = new PairingOffer();
  for (let i = 0; i < 5; i += 1) {
    assert.equal(offer.verifyHello(helloFor(offer, wrong.token)).ok, false);
  }
  assert.equal(offer.dead, true);
  assert.deepEqual(offer.verifyHello(helloFor(offer)), { ok: false, code: "bad-token" });
});

test("burned token cannot be reused", () => {
  const offer = new PairingOffer();
  const hello = helloFor(offer);
  assert.equal(offer.verifyHello(hello).ok, true);
  offer.burn();
  assert.equal(offer.verifyHello(hello).ok, false);
});
