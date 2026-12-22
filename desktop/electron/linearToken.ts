import { linearTokenPath } from "./paths.js";
import { secretFile } from "./secretFile.js";

export type LinearSession = {
  accessToken: string;
  userId: string;
  userName: string;
  organizationName: string;
};

const file = secretFile(linearTokenPath);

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

export type LinearStatus = {
  configured: boolean;
  oauthConfigured: boolean;
  userName?: string;
  organizationName?: string;
};

export function linearStatus(oauthConfigured: boolean): LinearStatus {
  const session = linearTokenStore.load();
  return {
    configured: Boolean(session),
    oauthConfigured,
    userName: session?.userName || undefined,
    organizationName: session?.organizationName || undefined,
  };
}

export const linearTokenStore = {
  configured(): boolean {
    return Boolean(this.load());
  },

  load(): LinearSession | null {
    return parseSession(file.load());
  },

  save(session: LinearSession): void {
    file.save(JSON.stringify(session));
    void import("./pluginSecretsSync.js").then((mod) => mod.notePluginSecretChanged("linear"));
  },

  clear(): void {
    file.clear();
    void import("./pluginSecretsSync.js").then((mod) => mod.notePluginSecretCleared("linear"));
  },
};
