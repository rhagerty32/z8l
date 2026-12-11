import { hydrateUiSettings } from "./uiSettingsMirror";

await hydrateUiSettings();
await import("./main");
