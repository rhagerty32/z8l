/** Disk and crypto edges for one plugin secret file. */
export type SecretFileIO = {
  read(): Buffer | null;
  write(payload: Buffer): void;
  remove(): void;
  encryptionAvailable(): boolean;
  encrypt(text: string): Buffer;
  decrypt(raw: Buffer): string;
};

function looksLikePlaintext(raw: Buffer): boolean {
  if (!raw.length) return false;
  for (const byte of raw) {
    if (byte === 9 || byte === 10 || byte === 13) continue;
    if (byte < 32 || byte > 126) return false;
  }
  return true;
}

export function createSecretFile(io: SecretFileIO) {
  function decode(raw: Buffer): { text: string; plaintext: boolean } | null {
    if (io.encryptionAvailable()) {
      try {
        const text = io.decrypt(raw).trim();
        return text ? { text, plaintext: false } : null;
      } catch {
        if (!looksLikePlaintext(raw)) return null;
      }
    }
    const text = raw.toString("utf8").trim();
    return text ? { text, plaintext: true } : null;
  }

  return {
    load(): string | null {
      const raw = io.read();
      if (!raw || raw.length === 0) return null;
      const decoded = decode(raw);
      if (!decoded) return null;
      if (decoded.plaintext && io.encryptionAvailable()) {
        io.write(io.encrypt(decoded.text));
      }
      return decoded.text;
    },

    save(value: string): void {
      const trimmed = value.trim();
      if (!trimmed) {
        this.clear();
        return;
      }
      const payload = io.encryptionAvailable() ? io.encrypt(trimmed) : Buffer.from(trimmed, "utf8");
      io.write(payload);
    },

    clear(): void {
      try {
        io.remove();
      } catch {
        /* ignore */
      }
    },
  };
}
