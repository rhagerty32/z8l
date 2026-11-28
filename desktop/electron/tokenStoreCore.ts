import type { GoogleSession } from "./types.js";

/** Disk and crypto edges for the Google session store, injectable for tests. */
export type TokenStoreIO = {
  read(): Buffer | null;
  write(payload: Buffer): void;
  remove(): void;
  encryptionAvailable(): boolean;
  encrypt(json: string): Buffer;
  decrypt(raw: Buffer): string;
};

/**
 * The Google session lives in memory after the first read. Before this, every
 * `load()` read the file and ran `safeStorage.decryptString` (a Keychain call on
 * macOS), several times per poll. `save` and `delete` keep the memory copy in step
 * with the file, and nothing else writes the file.
 */
export function createTokenStore(io: TokenStoreIO) {
  let memory: GoogleSession[] | null = null;

  function readFromDisk(): GoogleSession[] {
    const raw = io.read();
    if (!raw || raw.length === 0) return [];
    let json: string;
    try {
      json = io.encryptionAvailable() ? io.decrypt(raw) : raw.toString("utf8");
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
  }

  return {
    save(session: GoogleSession): void {
      const json = JSON.stringify({ [session.email]: session });
      const payload = io.encryptionAvailable() ? io.encrypt(json) : Buffer.from(json, "utf8");
      io.write(payload);
      memory = [session];
    },

    loadAll(): GoogleSession[] {
      if (memory === null) memory = readFromDisk();
      return memory;
    },

    load(): GoogleSession | null {
      const sessions = [...this.loadAll()].sort((a, b) => a.email.localeCompare(b.email));
      return sessions[0] ?? null;
    },

    delete(_email?: string): void {
      try {
        io.remove();
      } catch {
        /* ignore */
      }
      memory = [];
    },
  };
}
