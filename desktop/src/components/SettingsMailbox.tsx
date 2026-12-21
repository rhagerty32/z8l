import { useEffect, useState } from "react";
import { desktopAPI, type FilterDraftWire, type VacationWire } from "../desktopApi";
import { settingsFindId } from "../settingsKeyboard";
import type { AppState } from "../store";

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

  const labels = state.gmailLabels.filter((label) => label.id.startsWith("Label_"));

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
        <div className="pref-control-stack">
          <input
            aria-label="Filter from"
            placeholder="From (email or domain)"
            value={draft.from ?? ""}
            onChange={(e) => setDraft({ ...draft, from: e.target.value })}
          />
          <input
            aria-label="Filter subject"
            placeholder="Subject contains"
            value={draft.subject ?? ""}
            onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
          />
          <input
            aria-label="Filter search terms"
            placeholder="Search terms (Gmail syntax)"
            value={draft.query ?? ""}
            onChange={(e) => setDraft({ ...draft, query: e.target.value })}
          />
          <label>
            <input
              type="checkbox"
              checked={Boolean(draft.skipInbox)}
              onChange={(e) => setDraft({ ...draft, skipInbox: e.target.checked })}
            />{" "}
            Skip inbox (archive)
          </label>
          <label>
            <input
              type="checkbox"
              checked={Boolean(draft.markRead)}
              onChange={(e) => setDraft({ ...draft, markRead: e.target.checked })}
            />{" "}
            Mark as read
          </label>
          <label>
            <input
              type="checkbox"
              checked={Boolean(draft.star)}
              onChange={(e) => setDraft({ ...draft, star: e.target.checked })}
            />{" "}
            Star it
          </label>
          <label>
            <input
              type="checkbox"
              checked={Boolean(draft.trash)}
              onChange={(e) => setDraft({ ...draft, trash: e.target.checked })}
            />{" "}
            Delete it
          </label>
          <select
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
            className="ghost-chip is-primary"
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
          <div className="pref-control-stack">
            <label>
              <input
                type="checkbox"
                checked={vacation.enableAutoReply}
                onChange={(e) => setVacation({ ...vacation, enableAutoReply: e.target.checked })}
              />{" "}
              Vacation responder on
            </label>
            <input
              aria-label="Auto-reply subject"
              placeholder="Subject"
              value={vacation.responseSubject}
              onChange={(e) => setVacation({ ...vacation, responseSubject: e.target.value })}
            />
            <textarea
              aria-label="Auto-reply message"
              placeholder="Message"
              rows={5}
              value={vacation.responseBodyPlainText}
              onChange={(e) => setVacation({ ...vacation, responseBodyPlainText: e.target.value })}
            />
            <label>
              <input
                type="checkbox"
                checked={vacation.restrictToContacts}
                onChange={(e) => setVacation({ ...vacation, restrictToContacts: e.target.checked })}
              />{" "}
              Only reply to my contacts
            </label>
            <button
              className="ghost-chip is-primary"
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
