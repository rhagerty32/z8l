import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { AppleIntelligenceSetting, GeneralSection, PrefSwitch } from "./SettingsGeneral";
import { SettingsPluginKeySync } from "./SettingsPluginKeySync";

/**
 * Settings › Labs. Experiments that are off until asked for. Loaded lazily (see
 * settingsSections.tsx) like every section except General.
 */
export function SettingsLabs() {
  const prefs = useAppPrefs();
  return (
    <div className="settings-general settings-labs">
      <header className="settings-header">
        <div>
          <h2>Labs</h2>
          <p>Experiments. Off until you turn them on, and safe to turn back off.</p>
        </div>
      </header>
      <div className="settings-body settings-general-body">
        <AppleIntelligenceSetting />
        <GeneralSection
          kicker="Larger search model"
          note="Slightly better search by meaning, from a bigger model that runs on this Mac. Turning it on downloads about 81 MB (about 110 MB on disk), then re-indexes your mail in the background — meaning-based results return gradually as that runs, alongside exact-word matches. Turning it off switches back the same way."
          extra={
            <PrefSwitch
              label="Larger search model"
              on={prefs.labsLargerSearchModel}
              onChange={(on) => patchAppPrefs({ labsLargerSearchModel: on })}
            />
          }
        />
        <SettingsPluginKeySync />
      </div>
    </div>
  );
}
