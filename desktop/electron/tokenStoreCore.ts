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
 * The Google session, shared by three processes (the app, the quit-time
 * mail watcher, and any second copy of the app). Each process used to load
 * the file once and trust memory forever, so a refresh-token rotation or a
 * sign-out in one process was invisible to the others — and a stale process
 * could save its old session back over the rotated one.
 *
 * Now every load re-reads the file bytes (cheap) and only re-decrypts
 * (a Keychain call on macOS) when the bytes actually changed. `save`
 * re-reads first and never downgrades a same-account session another
 * process already rotated: the later-expiry tokens win, scopes union.
 * `delete(email)` only removes the file when it still holds that account,
 * so signing out of A cannot delete a session B just wrote.
 */
export function createTokenStore(io: TokenStoreIO) {
  let memory: GoogleSession[] | null = null;
  let lastRaw: Buffer | null | undefined;

  function parse(raw: Buffer | null): GoogleSession[] {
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

  function loadAll(): GoogleSession[] {
    const raw = io.read();
    if (memory !== null && lastRaw !== undefined) {
      const unchanged =
        (raw === null && lastRaw === null) ||
        (raw !== null && lastRaw !== null && raw.equals(lastRaw));
      if (unchanged) return memory;
    }
    memory = parse(raw);
    lastRaw = raw;
    return memory;
  }

  return {
    save(session: GoogleSession): void {
      const onDisk = loadAll().find(
        (s) => s.email.toLowerCase() === session.email.toLowerCase(),
      );
      let next = session;
      if (onDisk && onDisk.expiry > session.expiry) {
        next = {
          ...session,
          accessToken: onDisk.refreshToken !== session.refreshToken ? onDisk.accessToken : session.accessToken,
          refreshToken: onDisk.refreshToken,
          expiry: onDisk.expiry,
          scopes: [...new Set([...onDisk.scopes, ...session.scopes])],
        };
      }
      const json = JSON.stringify({ [next.email]: next });
      const payload = io.encryptionAvailable() ? io.encrypt(json) : Buffer.from(json, "utf8");
      io.write(payload);
      memory = [next];
      lastRaw = payload;
    },

    loadAll,

    load(): GoogleSession | null {
      const sessions = [...loadAll()].sort((a, b) => a.email.localeCompare(b.email));
      return sessions[0] ?? null;
    },

    delete(email?: string): void {
      if (email) {
        const current = loadAll();
        const target = email.trim().toLowerCase();
        if (current.length > 0 && !current.some((s) => s.email.toLowerCase() === target)) {
          return;
        }
      }
      try {
        io.remove();
      } catch {
        /* ignore */
      }
      memory = [];
      lastRaw = null;
    },
  };
}
