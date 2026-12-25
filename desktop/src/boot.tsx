import { hydrateUiSettings } from "./uiSettingsMirror";
import { startupMark, startupMeasure } from "./startupMarks";

startupMark("boot-start");

// UI settings must land before the app modules read localStorage (an update
// can wipe it; prefs.json holds the copy). The integrations chunk parses in
// parallel with that IPC instead of after it.
const uiSettingsReady = hydrateUiSettings();
const integrationsReady = import("./integrations");
await uiSettingsReady;
startupMark("ui-settings");

// Plugin secrets (Grok/Muse keys) are not needed for first paint: consumers
// subscribe via useIntegrations and update when hydration emits. Start the
// IPC now, in parallel with the main chunk, instead of serializing boot
// behind it. It still starts after the UI-settings restore, which may bring
// back the legacy localStorage keys it migrates.
const { hydratePluginSecrets } = await integrationsReady;
void hydratePluginSecrets().then(
  () => startupMark("plugin-secrets"),
  () => startupMark("plugin-secrets-failed"),
);

await import("./main");
startupMark("main-imported");
startupMeasure("boot-to-main", "boot-start", "main-imported");
