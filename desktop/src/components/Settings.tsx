import type { AppState } from "../store";
import { SettingsGeneral } from "./SettingsGeneral";
import {
  SettingsAccounts,
  SettingsCompose,
  SettingsDevices,
  SettingsFilters,
  SettingsIntegrations,
  SettingsLabs,
  SettingsLabels,
  SettingsReading,
  SettingsReview,
  SettingsShortcuts,
  SettingsSidebarPages,
  SettingsStats,
  SettingsTheme,
  SettingsThreadList,
} from "./settingsSections";

/**
 * Only the active section renders. General ships with the modal shell (it is
 * the default landing page); every other section is a lazy chunk preloaded at
 * idle / on nav hover, so neither opening nor switching waits on parsing.
 */
export function Settings({ state }: { state: AppState }) {
  return (
    <section className="settings-pane">
      {state.settingsSection === "general" ? <SettingsGeneral state={state} /> : null}
      {state.settingsSection === "compose" ? <SettingsCompose state={state} /> : null}
      {state.settingsSection === "accounts" ? <SettingsAccounts state={state} /> : null}
      {state.settingsSection === "stats" ? <SettingsStats state={state} /> : null}
      {state.settingsSection === "theme" ? <SettingsTheme /> : null}
      {state.settingsSection === "sidebar" ? <SettingsSidebarPages state={state} /> : null}
      {state.settingsSection === "threadlist" ? <SettingsThreadList state={state} /> : null}
      {state.settingsSection === "reading" ? <SettingsReading state={state} /> : null}
      {state.settingsSection === "shortcuts" ? <SettingsShortcuts /> : null}
      {state.settingsSection === "labels" ? <SettingsLabels state={state} /> : null}
      {state.settingsSection === "filters" ? <SettingsFilters state={state} /> : null}
      {state.settingsSection === "integrations" ? <SettingsIntegrations /> : null}
      {state.settingsSection === "devices" ? <SettingsDevices /> : null}
      {state.settingsSection === "labs" ? <SettingsLabs /> : null}
      {state.settingsSection === "review" ? (
        <SettingsReview accountId={state.account?.email ?? "local"} people={Object.values(state.people)} />
      ) : null}
    </section>
  );
}
