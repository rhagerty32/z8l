import { lazy, Suspense } from "react";
import type { AppState } from "../store";
import { SettingsAccounts } from "./SettingsAccounts";
import { SettingsGeneral } from "./SettingsGeneral";
import { SettingsCompose } from "./SettingsCompose";
import { SettingsIntegrations } from "./SettingsIntegrations";
import { SettingsFilters } from "./SettingsFilters";
import { SettingsLabels } from "./SettingsLabels";
import { SettingsShortcuts } from "./SettingsShortcuts";
import { SettingsSidebarPages } from "./SettingsSidebarPages";
import { SettingsStats } from "./SettingsStats";
import { SettingsTheme } from "./SettingsTheme";
import { SettingsThreadList } from "./SettingsThreadList";
import { SettingsReading } from "./SettingsThreads";

// Review Window settings are opened rarely; load them on first visit.
const SettingsReview = lazy(() => import("./SettingsReview").then((module) => ({ default: module.SettingsReview })));

// Devices carries the QR renderer; keep it out of the main bundle too.
const SettingsDevices = lazy(() => import("./SettingsDevices").then((module) => ({ default: module.SettingsDevices })));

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
      {state.settingsSection === "devices" ? (
        <Suspense
          fallback={
            <div className="settings-general settings-devices">
              <header className="settings-header">
                <div>
                  <h2>Devices</h2>
                  <p>Sync mail and setup straight from this Mac to your phone.</p>
                </div>
              </header>
              <div className="settings-body settings-general-body">
                <div className="devices-skeleton" aria-hidden>
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            </div>
          }
        >
          <SettingsDevices />
        </Suspense>
      ) : null}
      {state.settingsSection === "review" ? (
        <Suspense fallback={null}>
          <SettingsReview accountId={state.account?.email ?? "local"} people={Object.values(state.people)} />
        </Suspense>
      ) : null}
    </section>
  );
}
