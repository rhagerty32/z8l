import fs from "node:fs";
import { safeStorage } from "electron";
import { tokensPath } from "./paths.js";
import { createTokenStore } from "./tokenStoreCore.js";

export const tokenStore = createTokenStore({
  read() {
    try {
      return fs.readFileSync(tokensPath());
    } catch {
      return null;
    }
  },
  write(payload) {
    fs.writeFileSync(tokensPath(), payload, { mode: 0o600 });
  },
  remove() {
    fs.unlinkSync(tokensPath());
  },
  encryptionAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (json) => safeStorage.encryptString(json),
  decrypt: (raw) => safeStorage.decryptString(raw),
});
