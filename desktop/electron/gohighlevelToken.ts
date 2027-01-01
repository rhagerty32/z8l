import { gohighlevelTokenPath } from "./paths.js";
import { secretFile } from "./secretFile.js";

export type GoHighLevelCredentials = {
  token: string;
  locationId: string;
};

const file = secretFile(gohighlevelTokenPath);

export const gohighlevelTokenStore = {
  configured(): boolean {
    const creds = this.load();
    return Boolean(creds?.token && creds?.locationId);
  },

  load(): GoHighLevelCredentials | null {
    const raw = file.load();
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<GoHighLevelCredentials>;
      if (typeof parsed.token === "string" && typeof parsed.locationId === "string") {
        return { token: parsed.token, locationId: parsed.locationId };
      }
    } catch {
      /* fall through */
    }
    return null;
  },

  save(creds: GoHighLevelCredentials, opts?: { notifySecret?: boolean }): void {
    file.save(JSON.stringify(creds));
    if (opts?.notifySecret === false) return;
    void import("./pluginSecretsSync.js").then((mod) => {
      if (creds.token.trim()) mod.notePluginSecretChanged("gohighlevel");
      else mod.notePluginSecretCleared("gohighlevel");
    });
  },

  clear(): void {
    file.clear();
    void import("./pluginSecretsSync.js").then((mod) => mod.notePluginSecretCleared("gohighlevel"));
  },
};
