import { ticktickTokenPath } from "./paths.js";
import { secretFile } from "./secretFile.js";

const file = secretFile(ticktickTokenPath);

export const ticktickTokenStore = {
  configured(): boolean {
    return Boolean(this.load());
  },

  load(): string | null {
    return file.load();
  },

  save(token: string): void {
    file.save(token);
    void import("./pluginSecretsSync.js").then((mod) => {
      if (token.trim()) mod.notePluginSecretChanged("ticktick");
      else mod.notePluginSecretCleared("ticktick");
    });
  },

  clear(): void {
    file.clear();
    void import("./pluginSecretsSync.js").then((mod) => mod.notePluginSecretCleared("ticktick"));
  },
};
