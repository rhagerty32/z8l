import { hydrateUiSettings } from "./uiSettingsMirror";

await hydrateUiSettings();
const { hydratePluginSecrets } = await import("./integrations");
await hydratePluginSecrets();
await import("./main");
