import fs from "node:fs";
import { safeStorage } from "electron";
import { hubspotTokenPath } from "./paths.js";

function decode(raw: Buffer): string | null {
  try {
    const text = safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(raw)
      : raw.toString("utf8");
    const trimmed = text.trim();
    return trimmed || null;
  } catch {
    try {
      const trimmed = raw.toString("utf8").trim();
      return trimmed || null;
    } catch {
      return null;
    }
  }
}

export const hubspotTokenStore = {
  configured(): boolean {
    return Boolean(this.load());
  },

  load(): string | null {
    try {
      const raw = fs.readFileSync(hubspotTokenPath());
      if (!raw.length) return null;
      return decode(raw);
    } catch {
      return null;
    }
  },

  save(token: string): void {
    const trimmed = token.trim();
    if (!trimmed) {
      this.clear();
      return;
    }
    const payload = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(trimmed)
      : Buffer.from(trimmed, "utf8");
    fs.writeFileSync(hubspotTokenPath(), payload, { mode: 0o600 });
  },

  clear(): void {
    try {
      fs.unlinkSync(hubspotTokenPath());
    } catch {
      /* ignore */
    }
  },
};
