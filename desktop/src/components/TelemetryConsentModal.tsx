import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { track } from "../analytics";
import { PRIVACY_POLICY_URL, TELEMETRY_CONSENT_VERSION } from "../telemetryConsent";
import { PrefSwitch } from "./SettingsGeneral";

/**
 * One-time telemetry disclosure. Shown after first sign-in and to existing
 * installs that update without having been asked; answering (either way)
 * stamps the consent version so it does not nag. The single switch starts off
 * and stays off unless the user turns it on here. Settings › General can
 * later split crash reports and usage statistics.
 */
export function TelemetryConsentModal() {
  const prefs = useAppPrefs();
  const [enabled, setEnabled] = useState(prefs.crashReportsEnabled && prefs.usageStatsEnabled);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  const answer = (on: boolean) => {
    patchAppPrefs({
      crashReportsEnabled: on,
      usageStatsEnabled: on,
      telemetryConsentVersion: TELEMETRY_CONSENT_VERSION,
    });
    // After the patch, so an opt-in is already published to main; an
    // opt-out is dropped by main's consent gate, as it should be.
    track("feature_used", {
      feature: "onboarding",
      result: on ? "telemetry_consent_enabled" : "telemetry_consent_declined",
    });
  };

  return createPortal(
    <div className="settings-overlay telemetry-overlay" role="presentation">
      <div
        ref={dialogRef}
        className="telemetry-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="telemetry-modal-title"
        tabIndex={-1}
      >
        <h2 id="telemetry-modal-title">Help make z8l less buggy?</h2>
        <p className="telemetry-lead">Change this later in Settings › General.</p>

        <div className="telemetry-choice">
          <div>
            <strong>Anonymous diagnostics</strong>
            <p>Crash reports and usage statistics</p>
          </div>
          <PrefSwitch label="Share anonymous diagnostics" on={enabled} onChange={setEnabled} />
        </div>

        <p className="telemetry-note">
          <a href={PRIVACY_POLICY_URL} target="_blank" rel="noreferrer">
            Privacy policy
          </a>
        </p>

        <div className="telemetry-actions">
          <button type="button" className="telemetry-btn" onClick={() => answer(false)}>
            No thanks
          </button>
          <button
            type="button"
            className="telemetry-btn is-primary"
            onClick={() => answer(enabled)}
          >
            Save
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
