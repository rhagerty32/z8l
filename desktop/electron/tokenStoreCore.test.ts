import assert from "node:assert/strict";
import test from "node:test";
import { createTokenStore, type TokenStoreIO } from "./tokenStoreCore.js";
import type { GoogleSession } from "./types.js";

const session = (email: string): GoogleSession => ({
  email,
  name: email,
  accessToken: "a",
  refreshToken: "r",
  expiry: Date.now() + 3_600_000,
  scopes: [],
});

function memoryIO(initial: Buffer | null) {
  const calls = { read: 0, decrypt: 0, encrypt: 0, write: 0 };
  let disk = initial;
  const io: TokenStoreIO = {
    read: () => {
      calls.read += 1;
      return disk;
    },
    write: (p) => {
      calls.write += 1;
      disk = p;
    },
    remove: () => {
      disk = null;
    },
    encryptionAvailable: () => true,
    encrypt: (json) => Buffer.from(`enc:${json}`),
    decrypt: (raw) => {
      calls.decrypt += 1;
      return raw.toString("utf8").replace(/^enc:/, "");
    },
  };
  return { io, calls };
}

test("the session is decrypted once however often it is loaded", () => {
  const seed = Buffer.from(`enc:${JSON.stringify({ "me@x.com": session("me@x.com") })}`);
  const { io, calls } = memoryIO(seed);
  const store = createTokenStore(io);
  for (let i = 0; i < 25; i++) assert.equal(store.load()?.email, "me@x.com");
  assert.equal(calls.decrypt, 1);
  assert.equal(calls.read, 1);
});

test("save updates the in-memory session without another read or decrypt", () => {
  const { io, calls } = memoryIO(null);
  const store = createTokenStore(io);
  assert.equal(store.load(), null);
  store.save(session("a@x.com"));
  store.save({ ...session("a@x.com"), accessToken: "fresh" });
  assert.equal(store.load()?.accessToken, "fresh");
  assert.equal(calls.decrypt, 0);
  assert.equal(calls.write, 2);
});

test("delete clears memory and disk", () => {
  const { io } = memoryIO(null);
  const store = createTokenStore(io);
  store.save(session("a@x.com"));
  store.delete();
  assert.equal(store.load(), null);
});

test("sessions without a refresh token are ignored", () => {
  const bad = { email: "x@x.com", name: "x", accessToken: "a", refreshToken: "", expiry: 0, scopes: [] };
  const { io } = memoryIO(Buffer.from(`enc:${JSON.stringify({ "x@x.com": bad })}`));
  assert.equal(createTokenStore(io).load(), null);
});
