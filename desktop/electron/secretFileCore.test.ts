import assert from "node:assert/strict";
import test from "node:test";
import { createSecretFile, type SecretFileIO } from "./secretFileCore.js";

function memoryIO(initial: Buffer | null, encrypted = true) {
  let disk = initial;
  const io: SecretFileIO = {
    read: () => disk,
    write: (payload) => {
      disk = payload;
    },
    remove: () => {
      disk = null;
    },
    encryptionAvailable: () => encrypted,
    encrypt: (text) => Buffer.from(`enc:${text}`),
    decrypt: (raw) => {
      const text = raw.toString("utf8");
      if (!text.startsWith("enc:")) throw new Error("not encrypted");
      return text.slice(4);
    },
  };
  return { io, disk: () => disk };
}

test("a secret round-trips through the encrypted file", () => {
  const { io, disk } = memoryIO(null);
  const store = createSecretFile(io);
  store.save("ticktick-token");
  assert.equal(store.load(), "ticktick-token");
  assert.equal(disk()?.toString("utf8"), "enc:ticktick-token");
});

test("a leftover plaintext secret is re-encrypted on load", () => {
  const { io, disk } = memoryIO(Buffer.from("legacy-token"));
  const store = createSecretFile(io);
  assert.equal(store.load(), "legacy-token");
  assert.equal(disk()?.toString("utf8"), "enc:legacy-token");
});

test("an unreadable secret stays unread", () => {
  const { io } = memoryIO(Buffer.from([0, 1, 2, 255]));
  assert.equal(createSecretFile(io).load(), null);
});

test("ciphertext is never decoded as plaintext when encryption is unavailable", () => {
  const ciphertext = Buffer.concat([Buffer.from("v10"), Buffer.from([0x9f, 0x02, 0xff, 0x41, 0x80])]);
  const { io } = memoryIO(ciphertext, false);
  assert.equal(createSecretFile(io).load(), null);
});
