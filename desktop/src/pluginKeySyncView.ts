import type { PluginKeySyncStatus } from "./desktopApi";

export type PluginKeySyncBadgeTone = "off" | "partial" | "connected" | "warn" | "error";

export type PluginKeySyncBanner = {
  tone: "warn" | "danger";
  message: string;
  showRecovery: boolean;
};

export type PluginKeySyncView = {
  loading: boolean;
  badge: string;
  badgeTone: PluginKeySyncBadgeTone;
  note: string;
  fingerprint: string | null;
  showEnable: boolean;
  showRecoveryDisclosure: boolean;
  showRecoveryForm: boolean;
  recoveryReplace: boolean;
  showPairedActions: boolean;
  banner: PluginKeySyncBanner | null;
};

export const PLUGIN_KEY_SYNC_OFF_NOTE =
  "End-to-end encrypted. Only your paired devices can read plugin keys.";

export const PLUGIN_KEY_SYNC_ON_NOTE =
  "Plugin keys sync as ciphertext. This Mac keeps the master key. The server cannot read the keys.";

const LOADING_VIEW: PluginKeySyncView = {
  loading: true,
  badge: "Checking",
  badgeTone: "off",
  note: PLUGIN_KEY_SYNC_OFF_NOTE,
  fingerprint: null,
  showEnable: false,
  showRecoveryDisclosure: false,
  showRecoveryForm: false,
  recoveryReplace: false,
  showPairedActions: false,
  banner: null,
};

export function shortPluginKeyFingerprint(fingerprint: string | null): string | null {
  if (!fingerprint) return null;
  const compact = fingerprint.replace(/[^a-fA-F0-9]/g, "");
  if (compact.length < 8) return fingerprint;
  return compact.slice(0, 8);
}

export function pluginKeySyncView(
  status: PluginKeySyncStatus | null,
  recoveryOpen: boolean,
): PluginKeySyncView {
  if (!status) return LOADING_VIEW;

  const encryptionAvailable = status.encryptionAvailable;
  const paired = status.paired;
  const needsPairing = status.needsPairing;
  const mismatch = status.mismatch;
  const decryptFailed = status.decryptFailed;

  let badge = "Off";
  let badgeTone: PluginKeySyncBadgeTone = "off";
  if (!encryptionAvailable) {
    badge = "Unavailable";
    badgeTone = "error";
  } else if (mismatch) {
    badge = "Key mismatch";
    badgeTone = "error";
  } else if (decryptFailed) {
    badge = "Could not read";
    badgeTone = "warn";
  } else if (needsPairing) {
    badge = "Not set up";
    badgeTone = "partial";
  } else if (paired) {
    badge = "Encrypted sync active";
    badgeTone = "connected";
  }

  let banner: PluginKeySyncBanner | null = null;
  if (!encryptionAvailable) {
    banner = {
      tone: "danger",
      message: status.message ?? "This Mac cannot store a sync key.",
      showRecovery: false,
    };
  } else if (mismatch) {
    banner = {
      tone: "danger",
      message: status.message ?? "This device has a different sync key.",
      showRecovery: true,
    };
  } else if (decryptFailed) {
    banner = {
      tone: "warn",
      message: status.message ?? "A synced plugin key could not be read.",
      showRecovery: true,
    };
  } else if (needsPairing) {
    banner = {
      tone: "warn",
      message: status.message ?? "Pair this device to sync plugin keys.",
      showRecovery: true,
    };
  } else if (status.message) {
    banner = { tone: "warn", message: status.message, showRecovery: false };
  }

  const recoveryNeeded = needsPairing || mismatch || decryptFailed;
  const showRecoveryForm = encryptionAvailable && (recoveryNeeded || (!paired && recoveryOpen));

  return {
    loading: false,
    badge,
    badgeTone,
    note: paired && !needsPairing && !mismatch ? PLUGIN_KEY_SYNC_ON_NOTE : PLUGIN_KEY_SYNC_OFF_NOTE,
    fingerprint: paired ? shortPluginKeyFingerprint(status.fingerprint) : null,
    showEnable: encryptionAvailable && !paired && !needsPairing && !mismatch,
    showRecoveryDisclosure:
      encryptionAvailable && !paired && !needsPairing && !mismatch && !decryptFailed,
    showRecoveryForm,
    recoveryReplace: mismatch,
    showPairedActions: encryptionAvailable && paired,
    banner,
  };
}
