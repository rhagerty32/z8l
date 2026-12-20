import { slackTokenPath } from "./paths.js";
import { secretFile } from "./secretFile.js";

export type SlackSession = {
  accessToken: string;
  userId: string;
  teamId: string;
  teamName: string;
  userName: string;
};

const file = secretFile(slackTokenPath);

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
    return parseSession(file.load());
  },

  save(session: SlackSession): void {
    file.save(JSON.stringify(session));
  },

  clear(): void {
    file.clear();
  },
};
