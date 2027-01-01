import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, BookmarkCheck, RefreshCw, Search, X } from "lucide-react";
import gohighlevelIcon from "../assets/gohighlevel.svg";
import { desktopAPI, type CrmEmail, type GoHighLevelContact } from "../desktopApi";
import {
  GOHIGHLEVEL_PREVIEW_CONTACTS,
  refreshGoHighLevelStatus,
  useGoHighLevel,
} from "../gohighlevelStore";
import { groupCrmEmailThreads } from "../hubspotThreads";
import { initialsFrom } from "../person";
import { actions } from "../store";
import { isUiPreviewEnv } from "../uiPreview";
import { Avatar } from "./Avatar";
import { CrmThreadList } from "./CrmThreads";
import { PanelResizeHandle } from "./PanelResizeHandle";

/**
 * GoHighLevel under External (#140): the same rail/detail shape as HubSpot,
 * scoped to what the GHL API actually exposes read-only — contact search and
 * each contact's conversation email, synthesized into normal z8l threads.
 * Nothing is cached, indexed, or synced into the inbox; tracked contacts
 * persist summaries only, per device.
 */

const TRACKED_KEY = "z8l.gohighlevelTrackedContacts";

type TrackedContact = {
  id: string;
  name: string;
  email: string;
  companyName: string;
  tags: string[];
};

function loadTracked(): TrackedContact[] {
  try {
    const raw = localStorage.getItem(TRACKED_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is TrackedContact =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as TrackedContact).id === "string" &&
        typeof (item as TrackedContact).email === "string",
    );
  } catch {
    return [];
  }
}

function saveTracked(tracked: TrackedContact[]) {
  try {
    localStorage.setItem(TRACKED_KEY, JSON.stringify(tracked));
  } catch {
    /* ignore */
  }
}

const PREVIEW_EMAILS: CrmEmail[] = [
  {
    source: "gohighlevel",
    id: "ghl-preview-1",
    subject: "Welcome to Northline",
    text: "Hi Sam,\n\nThanks for signing up. Your onboarding call is booked for Tuesday at 10 AM.\n\n— Priya",
    html: "",
    direction: "outbound",
    from: "priya@northline.co",
    fromName: "Priya Shah",
    to: ["sam@example.com"],
    cc: [],
    timestamp: Date.now() - 1000 * 60 * 60 * 26,
    redacted: false,
    attachmentCount: 0,
  },
  {
    source: "gohighlevel",
    id: "ghl-preview-2",
    subject: "Re: Welcome to Northline",
    text: "Perfect, see you Tuesday. Anything I should bring?\n\nSam",
    html: "",
    direction: "inbound",
    from: "sam@example.com",
    fromName: "Sam Lee",
    to: ["priya@northline.co"],
    cc: [],
    timestamp: Date.now() - 1000 * 60 * 60 * 3,
    redacted: false,
    attachmentCount: 0,
  },
];

function contactMeta(contact: GoHighLevelContact | TrackedContact): string {
  const parts = [contact.companyName, contact.email].filter(Boolean);
  return parts.join(" · ");
}

export function GoHighLevelPage() {
  const gohighlevel = useGoHighLevel();
  const preview = isUiPreviewEnv();
  const previewMode = preview
    ? new URLSearchParams(window.location.search).get("gohighlevel")
    : null;
  const [query, setQuery] = useState(previewMode === "search" ? "sam" : "");
  const [results, setResults] = useState<GoHighLevelContact[]>(
    previewMode === "search" ? GOHIGHLEVEL_PREVIEW_CONTACTS : [],
  );
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [tracked, setTracked] = useState<TrackedContact[]>(() =>
    preview
      ? GOHIGHLEVEL_PREVIEW_CONTACTS.map((c) => ({
          id: c.id,
          name: c.name,
          email: c.email,
          companyName: c.companyName,
          tags: c.tags,
        }))
      : loadTracked(),
  );
  const [selected, setSelected] = useState<TrackedContact | null>(() =>
    previewMode === "detail"
      ? {
          id: "preview-1",
          name: "Sam Lee",
          email: "sam@example.com",
          companyName: "Acme",
          tags: ["vip", "lead"],
        }
      : null,
  );
  const [emails, setEmails] = useState<CrmEmail[]>(previewMode === "detail" ? PREVIEW_EMAILS : []);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const searchSeq = useRef(0);
  const detailSeq = useRef(0);

  useEffect(() => {
    void refreshGoHighLevelStatus();
  }, []);

  const needsSetup = !preview && (!gohighlevel.configured || !gohighlevel.historyEnabled);
  const searchActive = query.trim().length > 0;
  const threads = useMemo(() => groupCrmEmailThreads(emails), [emails]);
  const messageCount = useMemo(
    () => threads.reduce((sum, thread) => sum + thread.messages.length, 0),
    [threads],
  );
  const selectedTracked = selected ? tracked.some((item) => item.id === selected.id) : false;

  useEffect(() => {
    if (preview || needsSetup || !searchActive) return;
    const seq = ++searchSeq.current;
    setSearching(true);
    setSearchError(null);
    const timer = window.setTimeout(() => {
      const api = desktopAPI();
      if (!api?.gohighlevelSearch) {
        if (seq === searchSeq.current) {
          setSearching(false);
          setSearchError("GoHighLevel search needs the Electron app.");
        }
        return;
      }
      api
        .gohighlevelSearch(query.trim())
        .then((contacts) => {
          if (seq !== searchSeq.current) return;
          setResults(contacts);
          setSearching(false);
        })
        .catch((error: unknown) => {
          if (seq !== searchSeq.current) return;
          setResults([]);
          setSearching(false);
          setSearchError(
            error instanceof Error ? error.message : "GoHighLevel search failed.",
          );
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [preview, needsSetup, searchActive, query]);

  const openContact = useCallback(
    async (contact: TrackedContact) => {
      setSelected(contact);
      setDetailError(null);
      if (preview) {
        setEmails(PREVIEW_EMAILS);
        return;
      }
      const seq = ++detailSeq.current;
      setLoadingDetail(true);
      setEmails([]);
      try {
        const api = desktopAPI();
        if (!api?.gohighlevelEmailHistory) {
          throw new Error("GoHighLevel history needs the Electron app.");
        }
        const history = await api.gohighlevelEmailHistory(contact.email);
        if (seq !== detailSeq.current) return;
        setEmails(history);
      } catch (error) {
        if (seq !== detailSeq.current) return;
        setDetailError(
          error instanceof Error ? error.message : "Could not load GoHighLevel email.",
        );
      } finally {
        if (seq === detailSeq.current) setLoadingDetail(false);
      }
    },
    [preview],
  );

  const toggleTrack = () => {
    if (!selected) return;
    setTracked((prev) => {
      const next = prev.some((item) => item.id === selected.id)
        ? prev.filter((item) => item.id !== selected.id)
        : [selected, ...prev];
      if (!preview) saveTracked(next);
      return next;
    });
  };

  const contactRow = (contact: TrackedContact) => (
    <button
      key={contact.id}
      type="button"
      className={`ghl-contact-row${selected?.id === contact.id ? " is-selected" : ""}`}
      aria-current={selected?.id === contact.id || undefined}
      onClick={() => void openContact(contact)}
    >
      <Avatar
        person={{
          name: contact.name || contact.email,
          email: contact.email,
          initials: initialsFrom(contact.name || contact.email),
          color: "gray",
        }}
        size={28}
      />
      <span className="ghl-contact-row-main">
        <span className="ghl-contact-row-title">{contact.name || contact.email}</span>
        <span className="ghl-contact-row-sub">{contactMeta(contact)}</span>
        {contact.tags.length ? (
          <span className="ghl-contact-row-tags">{contact.tags.join(" · ")}</span>
        ) : null}
      </span>
    </button>
  );

  return (
    <section className="hubspot-page" aria-label="GoHighLevel">
      <div className="hubspot-page-rail list-pane">
        <PanelResizeHandle panel="conversationList" edge="end" />
        <header className="hubspot-page-head list-header">
          <img className="hubspot-page-icon" src={gohighlevelIcon} alt="" aria-hidden />
          <div className="hubspot-page-title">
            <h1>GoHighLevel</h1>
          </div>
        </header>
        {needsSetup ? null : (
          <div className="hubspot-page-rail-scroll list-scroll">
            <div className="hubspot-page-rail-tools">
              <label className="hubspot-page-search">
                <Search size={14} strokeWidth={2} aria-hidden />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search contacts…"
                  aria-label="Search GoHighLevel contacts"
                  autoFocus
                />
                {query ? (
                  <button type="button" aria-label="Clear search" onClick={() => setQuery("")}>
                    <X size={13} strokeWidth={2} aria-hidden />
                  </button>
                ) : null}
              </label>
            </div>
            {searchActive ? (
              <div className="hubspot-page-results" aria-live="polite">
                {searching ? <p className="hubspot-page-empty">Searching GoHighLevel…</p> : null}
                {searchError ? <p className="hubspot-page-error">{searchError}</p> : null}
                {!searching && !searchError && !results.length ? (
                  <p className="hubspot-page-empty">
                    No contacts match “{query.trim()}”.
                  </p>
                ) : null}
                <div className="ghl-contact-rows">
                  {results.map((contact) =>
                    contactRow({
                      id: contact.id,
                      name: contact.name,
                      email: contact.email,
                      companyName: contact.companyName,
                      tags: contact.tags,
                    }),
                  )}
                </div>
              </div>
            ) : (
              <div
                className="settings-reveal hubspot-tracked-reveal is-open"
              >
                <div className="settings-reveal-inner">
                  <div className="hubspot-tracked-group">
                    <span className="hubspot-tracked-group-head">
                      Tracked
                      <span className="hubspot-search-tab-count">{tracked.length}</span>
                    </span>
                    {tracked.length ? (
                      <div className="ghl-contact-rows">{tracked.map(contactRow)}</div>
                    ) : (
                      <p className="hubspot-page-empty">
                        Search for a contact and track them to keep them here.
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
      {needsSetup ? (
        <div className="hubspot-page-detail hubspot-page-setup-pane">
          <div className="hubspot-page-setup">
            <p>
              {!gohighlevel.configured
                ? "Connect GoHighLevel in Settings → Plugins → GoHighLevel to search contacts and read conversation email."
                : "CRM email history is off. Turn it on in Settings → Plugins → GoHighLevel — it’s independent of logging sent mail, so either can be on without the other. The Private Integration also needs conversations.readonly and conversations/message.readonly."}
            </p>
            <p className="hubspot-page-warning">
              Heads up: the Private Integration token is a sub-account credential. Anyone with it
              can read conversation email across the sub-account, including teammates’ — broader
              than their own GoHighLevel login may allow. Only turn this on if that visibility is
              intended.
            </p>
            <button
              type="button"
              className="primary-chip"
              onClick={() => actions().openSettings("integrations")}
            >
              Open GoHighLevel settings
            </button>
          </div>
        </div>
      ) : (
        <div className="hubspot-page-detail">
          {!selected ? (
            <div className="hubspot-page-detail-empty">
              <p>Search GoHighLevel or pick a tracked contact to read its email here, read-only.</p>
            </div>
          ) : (
            <>
              <div className="hubspot-detail-sticky">
                <header className="thread-header hubspot-detail-header">
                  <Avatar
                    person={{
                      name: selected.name || selected.email,
                      email: selected.email,
                      initials: initialsFrom(selected.name || selected.email),
                      color: "gray",
                    }}
                    size={32}
                  />
                  <div className="thread-heading">
                    <h2>
                      <span className="thread-subject" title={selected.name || selected.email}>
                        {selected.name || selected.email}
                      </span>
                    </h2>
                    <p className="thread-with">
                      {[
                        selected.companyName,
                        selected.email,
                        messageCount
                          ? `${messageCount} message${messageCount === 1 ? "" : "s"}`
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <div className="hubspot-page-detail-actions">
                    <button
                      type="button"
                      className={selectedTracked ? "hubspot-page-track is-tracked" : "hubspot-page-track"}
                      aria-pressed={selectedTracked}
                      onClick={toggleTrack}
                    >
                      {selectedTracked ? (
                        <BookmarkCheck size={14} strokeWidth={2} aria-hidden />
                      ) : (
                        <Bookmark size={14} strokeWidth={2} aria-hidden />
                      )}
                      {selectedTracked ? "Tracked" : "Track"}
                    </button>
                    <button
                      type="button"
                      className="hubspot-page-refresh"
                      disabled={loadingDetail}
                      onClick={() => void openContact(selected)}
                    >
                      <RefreshCw
                        size={13}
                        strokeWidth={2}
                        aria-hidden
                        className={loadingDetail ? "is-spinning" : undefined}
                      />
                      Refresh
                    </button>
                  </div>
                </header>
              </div>
              <div className="hubspot-page-detail-body">
                {selected.tags.length ? (
                  <p className="hubspot-page-thread-summary">
                    Tags · {selected.tags.join(" · ")}
                  </p>
                ) : null}
                {emails.length ? (
                  <>
                    <p className="hubspot-page-thread-summary">
                      Email · {threads.length} thread{threads.length === 1 ? "" : "s"} ·{" "}
                      {messageCount} message{messageCount === 1 ? "" : "s"}
                    </p>
                    <CrmThreadList key={selected.id} threads={threads} />
                  </>
                ) : loadingDetail ? (
                  <p className="hubspot-page-empty">Loading GoHighLevel email…</p>
                ) : detailError ? (
                  <p className="hubspot-page-error">{detailError}</p>
                ) : (
                  <p className="hubspot-page-empty">
                    No GoHighLevel conversation email for this contact yet. Email logged by z8l as
                    contact notes won’t appear here.
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
