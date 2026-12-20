import fs from "node:fs";
import { safeStorage } from "electron";
import { createSecretFile } from "./secretFileCore.js";

export function secretFile(filePath: () => string) {
  return createSecretFile({
    read() {
      try {
        return fs.readFileSync(filePath());
      } catch {
        return null;
      }
    },
    write(payload) {
      fs.writeFileSync(filePath(), payload, { mode: 0o600 });
    },
    remove() {
      fs.unlinkSync(filePath());
    },
    encryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (text) => safeStorage.encryptString(text),
    decrypt: (raw) => safeStorage.decryptString(raw),
  });
}
