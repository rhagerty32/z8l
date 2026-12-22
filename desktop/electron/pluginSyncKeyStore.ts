import fs from "node:fs";
import { safeStorage } from "electron";
import { MASTER_KEY_BYTES, bytesToBase64, base64ToBytes } from "./pluginSyncCrypto.js";
import { syncMasterKeyPath } from "./paths.js";

export type StoredMasterKey = { key: Uint8Array; keyVersion: number };

export function encryptionAvailable(): boolean {
  return safeStorage.isEncryptionAvailable();
}

export function loadMasterKey(): StoredMasterKey | null {
  if (!encryptionAvailable()) return null;
  try {
    const raw = fs.readFileSync(syncMasterKeyPath());
    const text = safeStorage.decryptString(raw);
    const parsed = JSON.parse(text) as { key?: unknown; keyVersion?: unknown };
    if (typeof parsed.key !== "string") return null;
    const key = base64ToBytes(parsed.key);
    if (key.length !== MASTER_KEY_BYTES) return null;
    const keyVersion = typeof parsed.keyVersion === "number" && parsed.keyVersion >= 1 ? parsed.keyVersion : 1;
    return { key, keyVersion };
  } catch {
    return null;
  }
}

export function saveMasterKey(key: Uint8Array, keyVersion: number): void {
  if (!encryptionAvailable()) throw new Error("safeStorage unavailable");
  if (key.length !== MASTER_KEY_BYTES) throw new Error("bad master key");
  const payload = safeStorage.encryptString(JSON.stringify({ key: bytesToBase64(key), keyVersion }));
  fs.writeFileSync(syncMasterKeyPath(), payload, { mode: 0o600 });
}

export function clearMasterKey(): void {
  try {
    fs.unlinkSync(syncMasterKeyPath());
  } catch {
    /* missing is fine */
  }
}
