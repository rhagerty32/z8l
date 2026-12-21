import { useEffect, useState } from "react";
import { desktopAPI, type FilterDraftWire, type VacationWire } from "../desktopApi";
import { settingsFindId } from "../settingsKeyboard";
import type { AppState } from "../store";
import { sidebarUserLabels } from "../todo";
import { ToggleRow } from "./SettingsGeneral";

/** Gmail filters + vacation responder, in Account settings. Gmail is the store; z8l is a form over it. */

type FilterRow = { id: string; description: string; block: boolean };

export function SettingsMailbox({ state }: { state: AppState }) {
  const [filters, setFilters] = useState<FilterRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<FilterDraftWire>({});
  const [vacation, setVacation] = useState<VacationWire | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const reload = async () => {
    const api = desktopAPI();
    if (api?.listFilterRules) setFilters(await api.listFilterRules().catch(() => []));
  };

  useEffect(() => {
    void reload();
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
      else {
        setSaved(note);
        await reload();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  const labels = sidebarUserLabels(state.gmailLabels).filter((label) => label.id.startsWith("Label_"));

  return (
    <>
      <section className="account-settings-well" data-settings-find={settingsFindId("Filters")}>
        <div className="account-settings-section-head">
          <h3 className="account-settings-kicker">Filters</h3>
          <p className="account-settings-note">
            Gmail filters run on new mail as it arrives, in every client. Blocking a sender is a
            filter that deletes their mail.
          </p>
        </div>
        {filters.length > 0 ? (
          <ul className="general-list">
            {filters.map((filter) => (
              <li key={filter.id}>
                <span className="general-list-title">{filter.description}</span>
                <button
                  className="ghost-chip"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () => desktopAPI()!.deleteFilterRule!(filter.id),
                      "Filter deleted.",
                    )
                  }
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="account-settings-note">No filters yet, or Gmail settings access hasn't been granted.</p>
        )}
        <div className="pref-control-stack mailbox-form">
          <input
            className="settings-text-input"
            aria-label="Filter from"
            placeholder="From (email or domain)"
            value={draft.from ?? ""}
            onChange={(e) => setDraft({ ...draft, from: e.target.value })}
          />
          <input
            className="settings-text-input"
            aria-label="Filter subject"
            placeholder="Subject contains"
            value={draft.subject ?? ""}
            onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
          />
          <input
            className="settings-text-input"
            aria-label="Filter search terms"
            placeholder="Search terms (Gmail syntax)"
            value={draft.query ?? ""}
            onChange={(e) => setDraft({ ...draft, query: e.target.value })}
          />
          <ToggleRow label="Skip inbox (archive)" on={Boolean(draft.skipInbox)} onChange={(on) => setDraft({ ...draft, skipInbox: on })} />
          <ToggleRow label="Mark as read" on={Boolean(draft.markRead)} onChange={(on) => setDraft({ ...draft, markRead: on })} />
          <ToggleRow label="Star it" on={Boolean(draft.star)} onChange={(on) => setDraft({ ...draft, star: on })} />
          <ToggleRow label="Delete it" on={Boolean(draft.trash)} onChange={(on) => setDraft({ ...draft, trash: on })} />
          <select
            className="settings-text-input mailbox-select"
            aria-label="Apply label"
            value={draft.labelId ?? ""}
            onChange={(e) => setDraft({ ...draft, labelId: e.target.value || undefined })}
          >
            <option value="">No label</option>
            {labels.map((label) => (
              <option key={label.id} value={label.id}>
                Label: {label.name}
              </option>
            ))}
          </select>
          <button
            className="primary-chip mailbox-submit"
            type="button"
            disabled={busy}
            onClick={() =>
              void run(() => desktopAPI()!.createFilterRule!(draft), "Filter created.").then(() =>
                setDraft({}),
              )
            }
          >
            Create filter
          </button>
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
