import { lazy, Suspense } from "react";
import type { AppState } from "../store";
import { SettingsAccounts } from "./SettingsAccounts";
import { SettingsGeneral } from "./SettingsGeneral";
import { SettingsTeam } from "./SettingsTeam";
import { SettingsIntegrations } from "./SettingsIntegrations";
import { SettingsLabels } from "./SettingsLabels";
import { SettingsShortcuts } from "./SettingsShortcuts";
import { SettingsSidebarPages } from "./SettingsSidebarPages";
import { SettingsSlash } from "./SettingsSlash";
import { SettingsSignature } from "./SettingsSignature";
import { SettingsStats } from "./SettingsStats";
import { SettingsTheme } from "./SettingsTheme";
import { SettingsThreadList } from "./SettingsThreadList";
import { SettingsThreads } from "./SettingsThreads";

// Review Window settings are opened rarely; load them on first visit.
const SettingsReview = lazy(() => import("./SettingsReview").then((module) => ({ default: module.SettingsReview })));

export function Settings({ state }: { state: AppState }) {
  return (
    <section className="settings-pane">
      {state.settingsSection === "general" ? <SettingsGeneral state={state} /> : null}
      {state.settingsSection === "team" ? <SettingsTeam state={state} /> : null}
      {state.settingsSection === "accounts" ? <SettingsAccounts state={state} /> : null}
      {state.settingsSection === "stats" ? <SettingsStats state={state} /> : null}
      {state.settingsSection === "theme" ? <SettingsTheme /> : null}
      {state.settingsSection === "sidebar" ? <SettingsSidebarPages state={state} /> : null}
      {state.settingsSection === "threadlist" ? <SettingsThreadList state={state} /> : null}
      {state.settingsSection === "threads" ? <SettingsThreads /> : null}
      {state.settingsSection === "shortcuts" ? <SettingsShortcuts /> : null}
      {state.settingsSection === "labels" ? <SettingsLabels state={state} /> : null}
      {state.settingsSection === "slash" ? <SettingsSlash /> : null}
      {state.settingsSection === "signature" ? <SettingsSignature state={state} /> : null}
      {state.settingsSection === "integrations" ? <SettingsIntegrations /> : null}
      {state.settingsSection === "review" ? (
        <Suspense fallback={null}>
          <SettingsReview accountId={state.account?.email ?? "local"} people={Object.values(state.people)} />
        </Suspense>
      ) : null}
    </section>
  );
}
