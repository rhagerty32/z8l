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
  },

  clear(): void {
    file.clear();
  },
};
