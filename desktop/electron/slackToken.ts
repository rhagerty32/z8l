import fs from "node:fs";
import { safeStorage } from "electron";
import { slackTokenPath } from "./paths.js";

export type SlackSession = {
  accessToken: string;
  userId: string;
  teamId: string;
  teamName: string;
  userName: string;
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

function parseSession(text: string | null): SlackSession | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as Partial<SlackSession>;
    if (!parsed.accessToken?.trim()) return null;
    return {
      accessToken: parsed.accessToken.trim(),
      userId: parsed.userId ?? "",
      teamId: parsed.teamId ?? "",
      teamName: parsed.teamName ?? "",
      userName: parsed.userName ?? "",
    };
  } catch {
    return null;
  }
}

export const slackTokenStore = {
  configured(): boolean {
    return Boolean(this.load());
  },

  load(): SlackSession | null {
    try {
      const raw = fs.readFileSync(slackTokenPath());
      if (!raw.length) return null;
      return parseSession(decode(raw));
    } catch {
      return null;
    }
  },

  save(session: SlackSession): void {
    const payload = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(JSON.stringify(session))
      : Buffer.from(JSON.stringify(session), "utf8");
    fs.writeFileSync(slackTokenPath(), payload, { mode: 0o600 });
  },

  clear(): void {
    try {
      fs.unlinkSync(slackTokenPath());
    } catch {
      /* ignore */
    }
  },
};
