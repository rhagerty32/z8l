import type { AppState } from "../store";
import { SettingsAccounts } from "./SettingsAccounts";
import { SettingsGeneral } from "./SettingsGeneral";
import { SettingsLabels } from "./SettingsLabels";
import { SettingsShortcuts } from "./SettingsShortcuts";
import { SettingsSlash } from "./SettingsSlash";
import { SettingsSignature } from "./SettingsSignature";
import { SettingsTheme } from "./SettingsTheme";
import { SettingsIntegrations } from "./SettingsIntegrations";

export function Settings({ state }: { state: AppState }) {
  return (
    <section className="settings-pane">
      {state.settingsSection === "general" ? <SettingsGeneral state={state} /> : null}
      {state.settingsSection === "accounts" ? <SettingsAccounts state={state} /> : null}
      {state.settingsSection === "theme" ? <SettingsTheme /> : null}
      {state.settingsSection === "shortcuts" ? <SettingsShortcuts /> : null}
      {state.settingsSection === "labels" ? <SettingsLabels state={state} /> : null}
      {state.settingsSection === "slash" ? <SettingsSlash /> : null}
      {state.settingsSection === "signature" ? <SettingsSignature state={state} /> : null}
      {state.settingsSection === "integrations" ? <SettingsIntegrations /> : null}
    </section>
  );
}
