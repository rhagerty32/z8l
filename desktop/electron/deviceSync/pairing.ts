import { randomBytes } from "node:crypto";
import { generateKeyPair, proofMatches, tokenProof, type KeyPair } from "./crypto.js";
import {
  PAIRING_MAX_ATTEMPTS,
  PAIRING_TTL_MS,
  b64url,
  buildQrPayload,
  fromB64url,
  type HelloMessage,
  type SyncErrorCode,
} from "./protocol.js";

/**
 * One live pairing offer: ephemeral X25519 keypair + 128-bit one-time token,
 * 5-minute expiry, single use, at most 5 hello attempts. Pure state machine;
 * the server drives it and the clock is injectable for tests.
 */
export class PairingOffer {
  readonly ephemeral: KeyPair;
  readonly token: Uint8Array;
  readonly expiresAt: number;
  private attempts = 0;
  private burned = false;

  constructor(
    private readonly now: () => number = Date.now,
    ephemeral: KeyPair = generateKeyPair(),
    token: Uint8Array = new Uint8Array(randomBytes(16)),
  ) {
    this.ephemeral = ephemeral;
    this.token = token;
    this.expiresAt = now() + PAIRING_TTL_MS;
  }

  get expired(): boolean {
    return this.now() >= this.expiresAt;
  }

  get dead(): boolean {
    return this.burned || this.expired || this.attempts >= PAIRING_MAX_ATTEMPTS;
  }

  qrPayload(input: {
    deviceId: string;
    addresses: string[];
    accountHint: string;
    deviceName: string;
  }): string {
    return buildQrPayload({
      deviceId: input.deviceId,
      publicKey: b64url(this.ephemeral.pub),
      token: b64url(this.token),
      addresses: input.addresses,
      accountHint: input.accountHint,
      deviceName: input.deviceName,
      expiresAt: this.expiresAt,
    });
  }

  /**
   * Check a pairing hello against the token. A correct proof does not burn
   * the token yet — that happens on confirm/reject/timeout via burn() — but
   * every attempt counts toward the rate limit, and once the limit is hit
   * the offer is dead even for the right proof.
   */
  verifyHello(hello: HelloMessage): { ok: true } | { ok: false; code: SyncErrorCode } {
    if (this.expired) return { ok: false, code: "expired" };
    if (this.burned || this.attempts >= PAIRING_MAX_ATTEMPTS) {
      return { ok: false, code: "bad-token" };
    }
    this.attempts += 1;
    const expected = tokenProof(
      this.token,
      fromB64url(hello.ephemeralPub),
      fromB64url(hello.identityPub),
    );
    if (!proofMatches(expected, hello.tokenProof)) {
      return { ok: false, code: "bad-token" };
    }
    return { ok: true };
  }

  /** Single-use: after confirm, reject, timeout, or cancel the token is gone. */
  burn(): void {
    this.burned = true;
    this.token.fill(0);
    this.ephemeral.priv.fill(0);
  }
}
