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
  assert.equal(calls.decrypt, 1, "decrypt only when the file bytes change");
  assert.ok(calls.read >= 25, "bytes are re-read so other processes are seen");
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

test("a rotation or sign-out in another process is seen, and stale saves do not clobber it", () => {
  const { io } = memoryIO(null);
  const app = createTokenStore(io);
  const watcher = createTokenStore(io);
  app.save({ ...session("a@x.com"), refreshToken: "r1", expiry: 1000, scopes: ["gmail"] });
  assert.equal(watcher.load()?.refreshToken, "r1");
  // Watcher rotates; the app's next load sees it without a restart.
  watcher.save({ ...session("a@x.com"), refreshToken: "r2", expiry: 2000, scopes: ["gmail", "calendar"] });
  assert.equal(app.load()?.refreshToken, "r2");
  // A stale save from the app (older expiry) keeps the rotated tokens and scopes.
  app.save({ ...session("a@x.com"), refreshToken: "r1", expiry: 1000, scopes: ["gmail"] });
  assert.equal(watcher.load()?.refreshToken, "r2");
  assert.deepEqual(watcher.load()?.scopes.sort(), ["calendar", "gmail"]);
  // Signing out of a different account does not delete this session.
  app.delete("other@x.com");
  assert.equal(watcher.load()?.email, "a@x.com");
  watcher.delete("a@x.com");
  assert.equal(app.load(), null, "sign-out in another process is seen");
});
