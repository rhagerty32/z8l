import type { AppState } from "../store";
import { SettingsAccounts } from "./SettingsAccounts";
import { SettingsShortcuts } from "./SettingsShortcuts";
import { SettingsSignature } from "./SettingsSignature";
import { SettingsTheme } from "./SettingsTheme";

export function Settings({ state }: { state: AppState }) {
  return (
    <section className="settings-pane">
      {state.settingsSection === "accounts" ? <SettingsAccounts state={state} /> : null}
      {state.settingsSection === "theme" ? <SettingsTheme /> : null}
      {state.settingsSection === "shortcuts" ? <SettingsShortcuts /> : null}
      {state.settingsSection === "signature" ? <SettingsSignature state={state} /> : null}
    </section>
  );
}
