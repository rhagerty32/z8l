import { gohighlevelTokenStore } from "./gohighlevelToken.js";
import { hubspotTokenStore } from "./hubspotToken.js";
import { linearTokenStore } from "./linearToken.js";
import { prefsStore } from "./mailStore.js";
import { grokKeyPath, museKeyPath } from "./paths.js";
import { extractIntegrationsSecrets, stripUiSettingsSecrets, type PluginSecretBundle } from "./pluginSecretsCore.js";
import { secretFile } from "./secretFile.js";
import { slackTokenStore } from "./slackToken.js";
import { ticktickTokenStore } from "./ticktickToken.js";

export const grokKeyStore = secretFile(grokKeyPath);
export const museKeyStore = secretFile(museKeyPath);

export function loadPluginSecrets(): PluginSecretBundle {
  return {
    grokKey: grokKeyStore.load() ?? "",
    museKey: museKeyStore.load() ?? "",
  };
}

export function savePluginSecret(kind: "grok" | "muse", key: string): PluginSecretBundle {
  if (kind === "grok") grokKeyStore.save(key);
  else museKeyStore.save(key);
  void import("./pluginSecretsSync.js").then((mod) => {
    if (key.trim()) mod.notePluginSecretChanged(kind);
    else mod.notePluginSecretCleared(kind);
  });
  return loadPluginSecrets();
}

/** Move leftover keys out of prefs.json, then keep only the public plugin settings there. */
export function migratePluginSecrets(): PluginSecretBundle {
  const saved = prefsStore.loadUiSettingsRaw();
  const leftover = extractIntegrationsSecrets(saved["z8l.integrations"]);
  if (leftover.grokKey && !grokKeyStore.load()) grokKeyStore.save(leftover.grokKey);
  if (leftover.museKey && !museKeyStore.load()) museKeyStore.save(leftover.museKey);
  const stripped = stripUiSettingsSecrets(saved);
  if (stripped["z8l.integrations"] !== saved["z8l.integrations"]) {
    prefsStore.saveUiSettings(stripped);
  }
  grokKeyStore.load();
  museKeyStore.load();
  hubspotTokenStore.load();
  slackTokenStore.load();
  linearTokenStore.load();
  ticktickTokenStore.load();
  gohighlevelTokenStore.load();
  return loadPluginSecrets();
}
