import type { PluginKeySyncStatus } from "./desktopApi";

/** In-memory plugin key sync for UI preview. Real IPC stays on the Mac app path. */
const PREVIEW_KEY =
  "Z8L1-PREV-IEWK-EY00-SYNC-PLUG-INKE-YS00-DEMO-ONLY-0000-TEST-KEY0";

let paired = false;
let needsPairing = false;
let mismatch = false;

function status(): PluginKeySyncStatus {
  return {
    encryptionAvailable: true,
    paired,
    needsPairing,
    mismatch,
    decryptFailed: false,
    message: mismatch
      ? "This device has a different sync key."
      : needsPairing
        ? "Pair this device to sync plugin keys."
        : null,
    keyVersion: paired ? 1 : null,
    fingerprint: paired ? "a1b2c3d4e5f60718" : null,
  };
}

export const pluginKeySyncPreview = {
  status: async () => status(),
  enable: async () => {
    paired = true;
    needsPairing = false;
    mismatch = false;
    return status();
  },
  qr: async () => (paired ? "z8l-plugin-preview-qr" : null),
  recovery: async () => (paired ? PREVIEW_KEY : null),
  enterRecovery: async (value: string) => {
    if (!value.trim().toUpperCase().startsWith("Z8L1-")) {
      throw new Error("invalid recovery key");
    }
    paired = true;
    needsPairing = false;
    mismatch = false;
    return status();
  },
  reset: async () => {
    paired = true;
    needsPairing = false;
    mismatch = false;
    return status();
  },
  copyRecovery: async () => {
    if (!paired) return false;
    try {
      await navigator.clipboard.writeText(PREVIEW_KEY);
      return true;
    } catch {
      return true;
    }
  },
};
