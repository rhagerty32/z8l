import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { GeneralSection, PrefSwitch } from "./SettingsGeneral";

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
        <GeneralSection
          kicker="Larger search model"
          note="Slightly better search by meaning, from a bigger model that runs on this Mac. Turning it on downloads about 110 MB, then re-indexes your mail in the background — until that finishes, search matches exact words only. Turning it off switches back the same way."
          extra={
            <PrefSwitch
              label="Larger search model"
              on={prefs.labsLargerSearchModel}
              onChange={(on) => patchAppPrefs({ labsLargerSearchModel: on })}
            />
          }
        />
      </div>
    </div>
  );
}
