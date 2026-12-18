import fs from "node:fs";
import { safeStorage } from "electron";
import { linearTokenPath } from "./paths.js";

export type LinearSession = {
  accessToken: string;
  userId: string;
  userName: string;
  organizationName: string;
};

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

function parseSession(text: string | null): LinearSession | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as Partial<LinearSession>;
    if (!parsed.accessToken?.trim()) return null;
    return {
      accessToken: parsed.accessToken.trim(),
      userId: parsed.userId ?? "",
      userName: parsed.userName ?? "",
      organizationName: parsed.organizationName ?? "",
    };
  } catch {
    return null;
  }
}

export const linearTokenStore = {
  configured(): boolean {
    return Boolean(this.load());
  },

  load(): LinearSession | null {
    try {
      const raw = fs.readFileSync(linearTokenPath());
      if (!raw.length) return null;
      return parseSession(decode(raw));
    } catch {
      return null;
    }
  },

  save(session: LinearSession): void {
    const payload = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(JSON.stringify(session))
      : Buffer.from(JSON.stringify(session), "utf8");
    fs.writeFileSync(linearTokenPath(), payload, { mode: 0o600 });
  },

  clear(): void {
    try {
      fs.unlinkSync(linearTokenPath());
    } catch {
      /* ignore */
    }
  },
};
