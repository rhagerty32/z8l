import { useEffect, useState } from "react";
import { desktopAPI, type VacationWire } from "../desktopApi";
import { settingsFindId } from "../settingsKeyboard";
import { actions } from "../store";
import { ToggleRow } from "./SettingsGeneral";

/** Vacation responder stays in Account settings. Filters live in Filters & forwarding. */

export function SettingsMailbox() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [vacation, setVacation] = useState<VacationWire | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    const api = desktopAPI();
    void api?.vacationSettings?.().then((result) => {
      if (result.ok) setVacation(result.value);
    }).catch(() => undefined);
  }, []);

  const run = async (fn: () => Promise<{ ok: true } | { ok: false; error: string }>, note: string) => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const result = await fn();
      if (!result.ok) setError(result.error);
      else setSaved(note);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="account-settings-well">
        <div className="account-settings-section-head">
          <h3 className="account-settings-kicker">Filters</h3>
          <p className="account-settings-note">
            Gmail filters and forwarding now live in{" "}
            <button type="button" className="settings-cross-link" onClick={() => actions().selectSettingsSection("filters")}>
              Filters & forwarding
            </button>
            .
          </p>
        </div>
      </section>

      <section className="account-settings-well" data-settings-find={settingsFindId("Vacation responder")}>
        <div className="account-settings-section-head">
          <h3 className="account-settings-kicker">Vacation responder</h3>
          <p className="account-settings-note">Gmail auto-replies while this is on.</p>
        </div>
        {vacation ? (
          <div className="pref-control-stack mailbox-form">
            <ToggleRow label="Vacation responder on" on={vacation.enableAutoReply} onChange={(on) => setVacation({ ...vacation, enableAutoReply: on })} />
            <input
              className="settings-text-input"
              aria-label="Auto-reply subject"
              placeholder="Subject"
              value={vacation.responseSubject}
              onChange={(e) => setVacation({ ...vacation, responseSubject: e.target.value })}
            />
            <textarea
              className="settings-text-input mailbox-textarea"
              aria-label="Auto-reply message"
              placeholder="Message"
              rows={5}
              value={vacation.responseBodyPlainText}
              onChange={(e) => setVacation({ ...vacation, responseBodyPlainText: e.target.value })}
            />
            <ToggleRow label="Only reply to my contacts" on={vacation.restrictToContacts} onChange={(on) => setVacation({ ...vacation, restrictToContacts: on })} />
            <button
              className="primary-chip mailbox-submit"
              type="button"
              disabled={busy}
              onClick={() =>
                void run(
                  () => desktopAPI()!.updateVacationSettings!(vacation),
                  "Vacation responder saved.",
                )
              }
            >
              Save vacation responder
            </button>
          </div>
        ) : (
          <p className="account-settings-note">Loading…</p>
        )}
      </section>
      {error ? (
        <p className="status-callout is-danger" role="alert">
          {error}
        </p>
      ) : null}
      {saved ? <p className="status-callout">{saved}</p> : null}
    </>
  );
}
