import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { PRIVACY_POLICY_URL, TELEMETRY_CONSENT_VERSION } from "../telemetryConsent";
import { PrefSwitch } from "./SettingsGeneral";

/**
 * One-time telemetry disclosure. Shown after first sign-in and to existing
 * installs that update without having been asked; answering (either way)
 * stamps the consent version so it does not nag. Both categories start off
 * and stay off unless the user turns them on here or in Settings › General.
 */
export function TelemetryConsentModal() {
  const prefs = useAppPrefs();
  const [crash, setCrash] = useState(prefs.crashReportsEnabled);
  const [usage, setUsage] = useState(prefs.usageStatsEnabled);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  const answer = (crashReportsEnabled: boolean, usageStatsEnabled: boolean) => {
    patchAppPrefs({
      crashReportsEnabled,
      usageStatsEnabled,
      telemetryConsentVersion: TELEMETRY_CONSENT_VERSION,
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
        <p className="telemetry-kicker">Privacy</p>
        <h2 id="telemetry-modal-title">Help make z8l less buggy?</h2>
        <p className="telemetry-lead">
          z8l can send two kinds of anonymous diagnostics. Both are{" "}
          <strong>off unless you turn them on</strong>, and you can change your mind anytime in
          Settings › General.
        </p>

        <div className="telemetry-choice">
          <div>
            <strong>Crash reports</strong>
            <p>
              After a crash: app version, macOS version, the error and stack trace, and the last
              ~50 log lines. Addresses, subjects, and message content are scrubbed out before
              anything is sent.
            </p>
          </div>
          <PrefSwitch label="Send crash reports" on={crash} onChange={setCrash} />
        </div>

        <div className="telemetry-choice">
          <div>
            <strong>Usage statistics</strong>
            <p>
              Daily totals only: launches, time in app, emails sent and received, error counts,
              and per-plugin use counts. No addresses, subjects, content, thread IDs, recipients,
              or search queries — and nothing is counted while this is off.
            </p>
          </div>
          <PrefSwitch label="Share usage statistics" on={usage} onChange={setUsage} />
        </div>

        <p className="telemetry-note">
          Both use one random anonymous install ID — not your email or Google account — and are
          stored in Supabase, deleted after 90 days. Turning a category off later deletes its
          queued data; turning both off deletes the install ID.{" "}
          <a href={PRIVACY_POLICY_URL} target="_blank" rel="noreferrer">
            Privacy policy
          </a>
        </p>

        <div className="telemetry-actions">
          <button type="button" className="telemetry-btn" onClick={() => answer(false, false)}>
            No thanks
          </button>
          <button
            type="button"
            className="telemetry-btn is-primary"
            onClick={() => answer(crash, usage)}
          >
            Save choices
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
