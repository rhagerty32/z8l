import fs from "node:fs";
import { safeStorage } from "electron";
import { tokensPath } from "./paths.js";
import type { GoogleSession } from "./types.js";

function readEncrypted(): Buffer | null {
  try {
    return fs.readFileSync(tokensPath());
  } catch {
    return null;
  }
}

export const tokenStore = {
  save(session: GoogleSession): void {
    const json = JSON.stringify({ [session.email]: session });
    let payload: Buffer;
    if (safeStorage.isEncryptionAvailable()) {
      payload = safeStorage.encryptString(json);
    } else {
      payload = Buffer.from(json, "utf8");
    }
    fs.writeFileSync(tokensPath(), payload, { mode: 0o600 });
  },

  loadAll(): GoogleSession[] {
    const raw = readEncrypted();
    if (!raw || raw.length === 0) return [];
    let json: string;
    try {
      json = safeStorage.isEncryptionAvailable()
        ? safeStorage.decryptString(raw)
        : raw.toString("utf8");
    } catch {
      try {
        json = raw.toString("utf8");
      } catch {
        return [];
      }
    }
    try {
      const map = JSON.parse(json) as Record<string, GoogleSession>;
      return Object.values(map).filter((s) => s?.email && s.refreshToken);
    } catch {
      return [];
    }
  },

  load(): GoogleSession | null {
    const sessions = this.loadAll().sort((a, b) => a.email.localeCompare(b.email));
    return sessions[0] ?? null;
  },

  delete(_email?: string): void {
    try {
      fs.unlinkSync(tokensPath());
    } catch {
      /* ignore */
    }
  },
};
