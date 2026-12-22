import { hubspotTokenPath } from "./paths.js";
import { secretFile } from "./secretFile.js";

const file = secretFile(hubspotTokenPath);

export const hubspotTokenStore = {
  configured(): boolean {
    return Boolean(this.load());
  },

  load(): string | null {
    return file.load();
  },

  save(token: string): void {
    file.save(token);
    void import("./pluginSecretsSync.js").then((mod) => {
      if (token.trim()) mod.notePluginSecretChanged("hubspot");
      else mod.notePluginSecretCleared("hubspot");
    });
  },

  clear(): void {
    file.clear();
    void import("./pluginSecretsSync.js").then((mod) => mod.notePluginSecretCleared("hubspot"));
  },
};
