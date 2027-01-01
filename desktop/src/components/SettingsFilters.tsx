import { ChevronLeft, ExternalLink, Mail, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  deserializeMailFilter,
  emptyMailFilterDraft,
  mailFilterMatchesQuery,
  validateMailFilterDraft,
  type MailFilterDraft,
  type MailFilterView,
} from "../../electron/gmailFilters.ts";
import { desktopAPI } from "../desktopApi";
import { settingsFindId } from "../settingsKeyboard";
import type { AppState } from "../store";
import { useSettingsSubpage } from "../settingsSubpage";
import { sidebarUserLabels } from "../todo";
import type { GmailLabel, InboxTab } from "../types";
import { EmptyState } from "./EmptyState";
import { InfoTip } from "./InfoTip";
import { ToggleRow } from "./SettingsGeneral";

const FILTER_CATEGORIES: { id: InboxTab; label: string }[] = [
  { id: "primary", label: "Primary" },
  { id: "social", label: "Social" },
  { id: "promotions", label: "Promotions" },
  { id: "updates", label: "Updates" },
  { id: "forums", label: "Forums" },
];

const PREVIEW_LABELS: GmailLabel[] = [
  { id: "Label_1", name: "Receipts", type: "user" },
  { id: "Label_2", name: "Urgent", type: "user" },
];

const PREVIEW_FILTERS: MailFilterView[] = [
  deserializeMailFilter(
    {
      id: "preview-1",
      criteria: { from: "billing@stripe.com", hasAttachment: true },
      action: { addLabelIds: ["Label_1"], removeLabelIds: ["INBOX"] },
    },
    PREVIEW_LABELS,
  ),
  deserializeMailFilter(
    {
      id: "preview-2",
      criteria: { from: "*@northline.co", subject: "invoice OR SOW" },
      action: { addLabelIds: ["STARRED"], removeLabelIds: ["UNREAD"] },
    },
    PREVIEW_LABELS,
  ),
  deserializeMailFilter(
    {
      id: "preview-3",
      criteria: { to: "team@acme.co", negatedQuery: "urgent", size: 5 * 1024 * 1024, sizeComparison: "larger" },
      action: { addLabelIds: ["TRASH"] },
    },
    PREVIEW_LABELS,
  ),
  deserializeMailFilter(
    {
      id: "preview-4",
      criteria: { from: "noreply@notifications.github.com", query: "dependabot" },
      action: { forward: "receipts@acme.co", removeLabelIds: ["INBOX"] },
    },
    PREVIEW_LABELS,
  ),
];

function draftFromView(view: MailFilterView): MailFilterDraft {
  return {
    from: view.from,
    to: view.to,
    subject: view.subject,
    includes: view.includes,
    excludes: view.excludes,
    hasAttachment: view.hasAttachment,
    sizeComparison: view.sizeComparison,
    sizeValue: view.sizeValue,
    sizeUnit: view.sizeUnit,
    addLabelIds: view.addLabelIds,
    removeLabelIds: view.removeLabelIds,
    skipInbox: view.skipInbox,
    markRead: view.markRead,
    star: view.star,
    neverSpam: view.neverSpam,
    trash: view.trash,
    forward: view.forward,
    category: view.category,
  };
}

function FilterPills({ pills }: { pills: MailFilterView["pills"] }) {
  if (!pills.length) return null;
  return (
    <div className="mail-filter-pills">
      {pills.map((pill) => (
        <span key={`${pill.kind}:${pill.text}`} className={pill.kind === "forward" ? "mail-filter-pill is-forward" : "mail-filter-pill"}>
          {pill.text}
        </span>
      ))}
    </div>
  );
}

function VerifyForwardingLink() {
  return (
    <button
      type="button"
      className="mail-filter-verify-link"
      onClick={() => void desktopAPI()?.openGmailForwardingSettings?.()}
    >
      Verify new address in Gmail Settings
      <ExternalLink size={12} strokeWidth={1.75} aria-hidden />
    </button>
  );
}

export function SettingsFilters({ state }: { state: AppState }) {
  const preview = Boolean(state.uiPreview);
  const labels = preview ? PREVIEW_LABELS : sidebarUserLabels(state.gmailLabels).filter((label) => label.id.startsWith("Label_"));
  const [filters, setFilters] = useState<MailFilterView[]>(preview ? PREVIEW_FILTERS : []);
  const [forwarding, setForwarding] = useState<string[]>(preview ? ["receipts@acme.co"] : []);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(!preview);
  const [needsScope, setNeedsScope] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editor, setEditor] = useState<{ id: string | null; draft: MailFilterDraft } | null>(null);
  // The editor is a drill-in page: its marker lives in the store so mouse
  // back returns to the filter list (and forward reopens the editor).
  const [editorPage, setEditorPage] = useSettingsSubpage<string>("filters");
  const [pendingDelete, setPendingDelete] = useState<MailFilterView | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const listScroll = useRef(0);
  const openEditor = (next: { id: string | null; draft: MailFilterDraft }) => {
    listScroll.current = bodyRef.current?.scrollTop ?? listScroll.current;
    setEditor(next);
    setEditorPage(next.id ? `edit:${encodeURIComponent(next.id)}` : "new");
  };
  const closeEditor = () => {
    setEditor(null);
    setEditorPage(null);
  };
  // History travel writes the marker without touching the local draft:
  // back (marker cleared) closes the editor, forward reopens it.
  useEffect(() => {
    if (!editorPage) {
      if (editor) setEditor(null);
      return;
    }
    const id = editorPage === "new" ? null : decodeURIComponent(editorPage.slice("edit:".length));
    if (editor && editor.id === id) return;
    if (id === null) {
      setEditor({ id: null, draft: emptyMailFilterDraft() });
      return;
    }
    const filter = filters.find((row) => row.id === id);
    if (filter) setEditor({ id, draft: draftFromView(filter) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- editor is the output, not an input
  }, [editorPage, filters]);
  useLayoutEffect(() => {
    // Back from the editor lands where the list was, not at the top.
    if (!editor && bodyRef.current) bodyRef.current.scrollTop = listScroll.current;
  }, [editor]);

  const reload = async () => {
    if (preview) return;
    const api = desktopAPI();
    if (!api?.listMailFilters) {
      setLoading(false);
      setError("Filters need the z8l desktop app.");
      return;
    }
    setLoading(true);
    try {
      const result = await api.listMailFilters();
      if (!result.ok && "needsScope" in result) {
        setNeedsScope(true);
        setFilters([]);
        setForwarding([]);
        setError(null);
      } else if (!result.ok) {
        setNeedsScope(false);
        setError(result.error);
      } else {
        setNeedsScope(false);
        setError(null);
        setFilters(result.filters);
        setForwarding(result.forwarding);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t load filters.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
  }, [preview, state.google?.email]);

  const visible = useMemo(
    () => filters.filter((filter) => mailFilterMatchesQuery(filter, query)),
    [filters, query],
  );

  const reconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await desktopAPI()?.grantGmailSettings?.();
      if (result && !result.ok) setError(result.error);
      else await reload();
    } finally {
      setBusy(false);
    }
  };

  if (editor) {
    return (
      <FilterEditor
        labels={labels}
        forwarding={forwarding}
        draft={editor.draft}
        editId={editor.id}
        preview={preview}
        busy={busy}
        onCancel={closeEditor}
        onSaved={async (warning) => {
          closeEditor();
          setNote(warning ?? (editor.id ? "Filter saved." : "Filter created."));
          await reload();
        }}
        onNeedsScope={() => {
          closeEditor();
          setNeedsScope(true);
        }}
      />
    );
  }

  return (
    <div className="settings-filters">
      <header className="settings-header">
        <div>
          <h2>Filters & forwarding</h2>
        </div>
        <div className="settings-header-actions">
          <button
            type="button"
            className="primary-chip mail-filter-new"
            data-settings-find={settingsFindId("New filter")}
            disabled={needsScope || busy || (!preview && !state.google)}
            onClick={() => openEditor({ id: null, draft: emptyMailFilterDraft() })}
          >
            <Plus size={14} strokeWidth={2} aria-hidden />
            New filter
          </button>
        </div>
      </header>

      <div ref={bodyRef} className="settings-body settings-filters-body">
        {needsScope ? (
          <section className="mail-filter-scope" role="status">
            <h3>Reconnect Gmail to manage filters</h3>
            <p>Reconnect to grant filter and forwarding access.</p>
            <button type="button" className="primary-chip" disabled={busy} onClick={() => void reconnect()}>
              {busy ? "Waiting on Google…" : "Reconnect Gmail"}
            </button>
          </section>
        ) : null}

        {!state.google && !preview ? (
          <EmptyState title="Connect Gmail" />
        ) : null}

        {(state.google || preview) && !needsScope ? (
          <>
            <section className="mail-filter-forward-card" data-settings-find={settingsFindId("Verified forwarding addresses")}>
              <div className="mail-filter-card-head">
                <h3>Verified forwarding addresses</h3>
                <VerifyForwardingLink />
              </div>
              {forwarding.length ? (
                <ul className="mail-filter-address-list">
                  {forwarding.map((email) => (
                    <li key={email}>
                      <Mail size={14} strokeWidth={1.75} aria-hidden />
                      <span>{email}</span>
                      <span className="mail-filter-verified">✓ Verified</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mail-filter-empty">No verified forwarding addresses yet.</p>
              )}
            </section>

            <div className="mail-filter-toolbar" data-settings-find={settingsFindId("Filters & forwarding")}>
              <label className="settings-search mail-filter-search">
                <Search size={14} strokeWidth={1.75} aria-hidden />
                <input
                  type="search"
                  value={query}
                  placeholder="Search filters by sender, label, or action..."
                  aria-label="Search filters by sender, label, or action"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              <span className="mail-filter-count">
                {visible.length} active filter{visible.length === 1 ? "" : "s"}
              </span>
            </div>

            {loading ? <p className="mail-filter-empty">Loading filters…</p> : null}
            {!loading && visible.length === 0 ? (
              <EmptyState title={query.trim() ? "No filters match" : "No filters yet"} />
            ) : null}
            <ul className="mail-filter-list">
              {visible.map((filter) => (
                <li key={filter.id} className="mail-filter-card">
                  <div className="mail-filter-card-top">
                    <p>{filter.criteriaLine}</p>
                    <div className="mail-filter-card-actions">
                      <button
                        type="button"
                        className="mail-filter-icon-btn"
                        aria-label="Edit filter"
                        onClick={() => openEditor({ id: filter.id, draft: draftFromView(filter) })}
                      >
                        <Pencil size={14} strokeWidth={1.75} />
                      </button>
                      <button
                        type="button"
                        className="mail-filter-icon-btn"
                        aria-label="Delete filter"
                        onClick={() => setPendingDelete(filter)}
                      >
                        <Trash2 size={14} strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>
                  <FilterPills pills={filter.pills} />
                </li>
              ))}
            </ul>
          </>
        ) : null}

        {error ? (
          <p className="status-callout is-danger" role="alert">
            {error}
          </p>
        ) : null}
        {note ? <p className="status-callout">{note}</p> : null}
      </div>

      {pendingDelete ? (
        <FilterDeleteDialog
          filter={pendingDelete}
          busy={busy}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            void (async () => {
              setBusy(true);
              try {
                if (preview) {
                  setFilters((rows) => rows.filter((row) => row.id !== pendingDelete.id));
                } else {
                  const result = await desktopAPI()?.deleteMailFilter?.(pendingDelete.id);
                  if (result && !result.ok && "needsScope" in result) setNeedsScope(true);
                  else if (result && !result.ok) setError(result.error);
                  else await reload();
                }
                setPendingDelete(null);
              } finally {
                setBusy(false);
              }
            })();
          }}
        />
      ) : null}
    </div>
  );
}

function FilterEditor({
  labels,
  forwarding,
  draft: initial,
  editId,
  preview,
  busy,
  onCancel,
  onSaved,
  onNeedsScope,
}: {
  labels: GmailLabel[];
  forwarding: string[];
  draft: MailFilterDraft;
  editId: string | null;
  preview: boolean;
  busy: boolean;
  onCancel: () => void;
  onSaved: (warning?: string) => Promise<void>;
  onNeedsScope: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [applyExisting, setApplyExisting] = useState(false);
  const [matchCount, setMatchCount] = useState<number | null>(null);
  const [matchLoading, setMatchLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matchGen = useRef(0);
  const hint = validateMailFilterDraft(draft);
  const canSave = !hint && !saving && !busy;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  useEffect(() => {
    if (!draft.from && !draft.to && !draft.subject && !draft.includes && !draft.excludes && !draft.hasAttachment && !(draft.sizeComparison && draft.sizeValue)) {
      setMatchCount(null);
      setMatchLoading(false);
      return;
    }
    const gen = ++matchGen.current;
    setMatchLoading(true);
    const timer = window.setTimeout(() => {
      if (preview) {
        setMatchCount(3);
        setMatchLoading(false);
        return;
      }
      void desktopAPI()
        ?.countMailFilterMatches?.(draft)
        .then((result) => {
          if (gen !== matchGen.current) return;
          if (result?.ok) setMatchCount(result.count);
          else setMatchCount(null);
        })
        .catch(() => {
          if (gen === matchGen.current) setMatchCount(null);
        })
        .finally(() => {
          if (gen === matchGen.current) setMatchLoading(false);
        });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [draft, preview]);

  const patch = (next: Partial<MailFilterDraft>) => setDraft((current) => ({ ...current, ...next }));

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      if (preview) {
        await onSaved();
        return;
      }
      const result = await desktopAPI()?.saveMailFilter?.(draft, editId ?? undefined, applyExisting && (matchCount ?? 0) > 0);
      if (!result) {
        setError("Filters need the z8l desktop app.");
        return;
      }
      if (!result.ok && "needsScope" in result) {
        onNeedsScope();
        return;
      }
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await onSaved(result.warning);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t save the filter.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings-filters is-editing">
      <header className="settings-header mail-filter-editor-head">
        <div>
          <button type="button" className="settings-page-back" onClick={onCancel}>
            <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
            Filters & forwarding
          </button>
          <h2>{editId ? "Edit filter" : "New filter"}</h2>
        </div>
        {!matchLoading && matchCount != null ? (
          <p className="mail-filter-match-count">
            Matches {matchCount} existing thread{matchCount === 1 ? "" : "s"}
          </p>
        ) : null}
      </header>

      <div className="settings-body settings-filters-body">
        <section className="mail-filter-form-card">
          <h3>When a message matches</h3>
          <div className="mail-filter-grid">
            <label>
              From
              <input className="settings-text-input" value={draft.from} onChange={(event) => patch({ from: event.target.value })} />
            </label>
            <label>
              To / Cc / Bcc
              <input className="settings-text-input" value={draft.to} onChange={(event) => patch({ to: event.target.value })} />
            </label>
            <label>
              Subject
              <input className="settings-text-input" value={draft.subject} onChange={(event) => patch({ subject: event.target.value })} />
            </label>
            <label>
              Includes the words
              <input className="settings-text-input" value={draft.includes} onChange={(event) => patch({ includes: event.target.value })} />
            </label>
            <label>
              Doesn't have
              <input className="settings-text-input" value={draft.excludes} onChange={(event) => patch({ excludes: event.target.value })} />
            </label>
            <div className="mail-filter-size">
              <span>Size</span>
              <div className="mail-filter-size-row">
                <select
                  className="settings-text-input"
                  aria-label="Size comparison"
                  value={draft.sizeComparison}
                  onChange={(event) => patch({ sizeComparison: event.target.value as MailFilterDraft["sizeComparison"] })}
                >
                  <option value="">Any size</option>
                  <option value="larger">Greater than</option>
                  <option value="smaller">Less than</option>
                </select>
                <input
                  className="settings-text-input"
                  aria-label="Size value"
                  inputMode="decimal"
                  placeholder="0"
                  value={draft.sizeValue}
                  onChange={(event) => patch({ sizeValue: event.target.value })}
                />
                <select
                  className="settings-text-input"
                  aria-label="Size unit"
                  value={draft.sizeUnit}
                  onChange={(event) => patch({ sizeUnit: event.target.value as MailFilterDraft["sizeUnit"] })}
                >
                  <option value="mb">MB</option>
                  <option value="kb">KB</option>
                  <option value="bytes">Bytes</option>
                </select>
              </div>
            </div>
          </div>
          <ToggleRow label="Has attachment" on={draft.hasAttachment} onChange={(on) => patch({ hasAttachment: on })} />
        </section>

        <section className="mail-filter-form-card">
          <h3>Do the following</h3>
          <div className="mail-filter-grid">
            <LabelPicker
              label="Add labels"
              labels={labels}
              selected={draft.addLabelIds}
              emptyAction="+ Add label"
              onChange={(addLabelIds) => patch({ addLabelIds })}
            />
            <LabelPicker
              label="Remove labels"
              labels={labels}
              selected={draft.removeLabelIds}
              emptyAction="Select labels to remove..."
              onChange={(removeLabelIds) => patch({ removeLabelIds })}
            />
            <label>
              Send to category
              <select
                className="settings-text-input"
                aria-label="Send to category"
                value={draft.category}
                onChange={(event) => patch({ category: event.target.value as MailFilterDraft["category"] })}
              >
                <option value="">No category</option>
                {FILTER_CATEGORIES.map((tab) => (
                  <option key={tab.id} value={tab.id}>
                    {tab.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="mail-filter-grid mail-filter-toggles">
            <ToggleRow label="Skip the inbox (Archive)" on={draft.skipInbox} onChange={(on) => patch({ skipInbox: on })} />
            <ToggleRow label="Mark as read" on={draft.markRead} onChange={(on) => patch({ markRead: on })} />
            <ToggleRow label="Star it" on={draft.star} onChange={(on) => patch({ star: on })} />
            <ToggleRow label="Never send to Spam" on={draft.neverSpam} onChange={(on) => patch({ neverSpam: on })} />
            <div className="mail-filter-trash">
              <ToggleRow label="Delete it (Trash)" on={draft.trash} onChange={(on) => patch({ trash: on })} />
            </div>
          </div>
          <div className="mail-filter-forward-pick">
            <label>
              <span>
                Forward to
                <InfoTip text="New addresses must be verified in Gmail first." />
              </span>
              <select
                className="settings-text-input"
                value={draft.forward}
                onChange={(event) => patch({ forward: event.target.value })}
              >
                <option value="">Don't forward</option>
                {forwarding.map((email) => (
                  <option key={email} value={email}>
                    {email} · Verified
                  </option>
                ))}
              </select>
            </label>
            <VerifyForwardingLink />
          </div>
        </section>

        {error ? (
          <p className="status-callout is-danger" role="alert">
            {error}
          </p>
        ) : null}

        <footer className="mail-filter-editor-foot">
          <label className="mail-filter-apply">
            <input
              type="checkbox"
              checked={applyExisting}
              onChange={(event) => setApplyExisting(event.target.checked)}
            />
            Also apply filter to {matchCount ?? 0} matching conversation{(matchCount ?? 0) === 1 ? "" : "s"}
          </label>
          <div className="mail-filter-editor-actions">
            {hint ? <span className="mail-filter-hint">{hint}</span> : null}
            <button type="button" className="ghost-chip" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="primary-chip" disabled={!canSave} onClick={() => void save()}>
              {saving ? "Saving…" : "Save filter"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function LabelPicker({
  label,
  labels,
  selected,
  emptyAction,
  onChange,
}: {
  label: string;
  labels: GmailLabel[];
  selected: string[];
  emptyAction: string;
  onChange: (ids: string[]) => void;
}) {
  const available = labels.filter((item) => !selected.includes(item.id));
  return (
    <div className="mail-filter-label-pick">
      <span>{label}</span>
      <div className="mail-filter-label-well">
        {selected.map((id) => {
          const name = labels.find((item) => item.id === id)?.name ?? id;
          return (
            <span key={id} className="mail-filter-chip">
              {name}
              <button type="button" aria-label={`Remove ${name}`} onClick={() => onChange(selected.filter((item) => item !== id))}>
                <X size={12} strokeWidth={2} />
              </button>
            </span>
          );
        })}
        <select
          className="mail-filter-label-add"
          aria-label={label}
          value=""
          onChange={(event) => {
            if (event.target.value) onChange([...selected, event.target.value]);
          }}
        >
          <option value="">{emptyAction}</option>
          {available.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function FilterDeleteDialog({
  filter,
  busy,
  onCancel,
  onConfirm,
}: {
  filter: MailFilterView;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  return createPortal(
    <div
      className="filter-delete-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="filter-delete-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div className="filter-delete-card">
        <h3 id="filter-delete-title">Delete filter?</h3>
        <div className="filter-delete-summary">
          <p>{filter.criteriaLine}</p>
          <div className="filter-delete-arrow">
            <span aria-hidden>→</span>
            <FilterPills pills={filter.pills} />
          </div>
        </div>
        <p className="filter-delete-copy">Existing mail and labels won't change.</p>
        <footer>
          <button ref={cancelRef} type="button" className="ghost-chip" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="mail-filter-delete-btn" disabled={busy} onClick={onConfirm}>
            Delete filter
          </button>
        </footer>
      </div>
    </div>,
    document.querySelector(".settings-modal") ?? document.body,
  );
}