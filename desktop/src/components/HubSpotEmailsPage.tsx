import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, BookmarkCheck, RefreshCw, Search, X } from "lucide-react";
import hubspotIcon from "../assets/hubspot.webp";
import { relativeDayLabel } from "../contactPageData";
import { desktopAPI, type CrmEmail, type HubSpotRecord } from "../desktopApi";
import { filterHubSpotPreview, refreshHubSpotApi, useHubSpot } from "../hubspotStore";
import {
  applyTrackedRefresh,
  loadTrackedThreads,
  saveTrackedThreads,
  sortTrackedThreads,
  trackThread,
  trackedKey,
  untrackThread,
  type HubSpotTrackedKind,
  type HubSpotTrackedThread,
} from "../hubspotTracked";
import { actions } from "../store";
import { isUiPreviewEnv } from "../uiPreview";
import { RawHtmlViewer } from "./lazyViews";

type Selection = {
  kind: HubSpotTrackedKind;
  id: string;
  title: string;
  subtitle: string;
};

const KIND_LABEL: Record<HubSpotTrackedKind, string> = {
  contact: "Contact",
  company: "Company",
  deal: "Deal",
  email: "Email",
};

/* UI-preview fixtures so the page can be screenshotted without a token. */
const PREVIEW_EMAILS: CrmEmail[] = [
  {
    source: "hubspot",
    id: "pe2",
    subject: "Re: Q3 offsite — parking counts",
    text: "Thanks Ryan — the counts work for us. Can you send the updated quote for the pilot lots before Friday?",
    html: "",
    direction: "inbound",
    from: "maya@northline.co",
    to: ["ryan@spotparking.com"],
    cc: [],
    timestamp: Date.now() - 3_600_000,
    redacted: false,
    attachmentCount: 1,
  },
  {
    source: "hubspot",
    id: "pe1",
    subject: "Q3 offsite — parking counts",
    text: "Maya — attached are the counts from the pilot lots. Happy to walk through them this week.",
    html: "",
    direction: "outbound",
    from: "ryan@spotparking.com",
    to: ["maya@northline.co"],
    cc: [],
    timestamp: Date.now() - 86_400_000,
    redacted: false,
    attachmentCount: 0,
  },
];

function previewTracked(): HubSpotTrackedThread[] {
  const now = Date.now();
  return [
    {
      key: "deal:3",
      kind: "deal",
      id: "3",
      title: "Q3 offsite",
      subtitle: "$18,400 · Negotiation",
      trackedAt: now - 604_800_000,
      lastActivityAt: now - 3_600_000,
      emailCount: 2,
      latestSubject: "Re: Q3 offsite — parking counts",
      refreshedAt: now,
    },
    {
      key: "contact:4",
      kind: "contact",
      id: "4",
      title: "Jordan Lee",
      subtitle: "jordan@northline.co",
      trackedAt: now - 1_209_600_000,
      lastActivityAt: now - 172_800_000,
      emailCount: 5,
      latestSubject: "Pilot expansion timeline",
      refreshedAt: now,
    },
  ];
}

async function fetchEmailsFor(kind: HubSpotTrackedKind, id: string): Promise<CrmEmail[]> {
  if (isUiPreviewEnv()) return PREVIEW_EMAILS;
  const api = desktopAPI();
  if (kind === "email") {
    if (!api?.hubspotEmailThread) throw new Error("HubSpot needs the Electron app.");
    return api.hubspotEmailThread(id);
  }
  if (!api?.hubspotRecordEmails) throw new Error("HubSpot needs the Electron app.");
  return api.hubspotRecordEmails(kind, id);
}

/**
 * HubSpot Emails page: search contacts/companies/deals/email in HubSpot,
 * open one read-only, and track threads so their latest activity stays one
 * click away. Nothing syncs into the inbox; bodies are fetched on demand
 * and never stored — only tracked pins + summaries persist locally.
 * Independent of BCC tracking: this page exists only behind the CRM
 * search/history opt-in.
 */
export function HubSpotEmailsPage() {
  const hubspot = useHubSpot();
  const preview = isUiPreviewEnv();
  const previewMode = preview
    ? new URLSearchParams(window.location.search).get("hubspotEmails")
    : null;
  const [query, setQuery] = useState(previewMode === "search" ? "northline" : "");
  const [records, setRecords] = useState<HubSpotRecord[]>([]);
  const [emailHits, setEmailHits] = useState<CrmEmail[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(
    previewMode === "detail"
      ? { kind: "deal", id: "3", title: "Q3 offsite", subtitle: "$18,400 \u00b7 Negotiation" }
      : null,
  );
  const [emails, setEmails] = useState<CrmEmail[]>(previewMode === "detail" ? PREVIEW_EMAILS : []);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [openEmailId, setOpenEmailId] = useState<string | null>(previewMode === "detail" ? "pe2" : null);
  const [tracked, setTracked] = useState<HubSpotTrackedThread[]>(() =>
    preview ? previewTracked() : loadTrackedThreads(),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState<string | null>(null);
  const searchSeq = useRef(0);
  const detailSeq = useRef(0);

  useEffect(() => {
    refreshHubSpotApi();
  }, []);

  const persist = useCallback(
    (next: HubSpotTrackedThread[]) => {
      setTracked(next);
      if (!preview) saveTrackedThreads(next);
    },
    [preview],
  );

  const refreshTracked = useCallback(
    async (threads: HubSpotTrackedThread[]) => {
      if (!threads.length || preview) return;
      setRefreshing(true);
      setRefreshNote(null);
      let next = threads;
      let failures = 0;
      await Promise.all(
        threads.map(async (thread) => {
          try {
            const fresh = await fetchEmailsFor(thread.kind, thread.id);
            next = applyTrackedRefresh(next, thread.key, fresh, Date.now());
          } catch {
            failures += 1;
          }
        }),
      );
      persist(next);
      setRefreshing(false);
      if (failures) {
        setRefreshNote(
          `Couldn’t refresh ${failures} tracked thread${failures === 1 ? "" : "s"} — showing the last known activity.`,
        );
      }
    },
    [persist],
  );

  // Re-fetch tracked activity whenever the page opens.
  const openedRef = useRef(false);
  useEffect(() => {
    if (openedRef.current) return;
    openedRef.current = true;
    if (preview || (hubspot.historyEnabled && hubspot.apiConfigured)) {
      void refreshTracked(tracked);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const q = query.trim();
    const seq = ++searchSeq.current;
    if (q.length < 2) {
      setRecords([]);
      setEmailHits([]);
      setSearching(false);
      setSearchError(null);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          if (preview) {
            if (seq !== searchSeq.current) return;
            setRecords(filterHubSpotPreview(q));
            setEmailHits(
              PREVIEW_EMAILS.filter((item) =>
                `${item.subject} ${item.text} ${item.from}`.toLowerCase().includes(q.toLowerCase()),
              ),
            );
            setSearchError(null);
            return;
          }
          const api = desktopAPI();
          if (!api?.hubspotSearch || !api?.hubspotSearchEmails) {
            throw new Error("HubSpot needs the Electron app.");
          }
          const [foundRecords, foundEmails] = await Promise.all([
            api.hubspotSearch(q),
            api.hubspotSearchEmails(q).catch(() => [] as CrmEmail[]),
          ]);
          if (seq !== searchSeq.current) return;
          setRecords(foundRecords);
          setEmailHits(foundEmails);
          setSearchError(null);
        } catch (err) {
          if (seq !== searchSeq.current) return;
          setRecords([]);
          setEmailHits([]);
          setSearchError(err instanceof Error ? err.message : "HubSpot search failed.");
        } finally {
          if (seq === searchSeq.current) setSearching(false);
        }
      })();
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, preview]);

  const openSelection = useCallback(
    async (next: Selection) => {
      setSelection(next);
      setOpenEmailId(next.kind === "email" ? next.id : null);
      setLoadingDetail(true);
      setDetailError(null);
      const seq = ++detailSeq.current;
      try {
        const fresh = await fetchEmailsFor(next.kind, next.id);
        if (seq !== detailSeq.current) return;
        setEmails(fresh);
        // Opening a tracked thread refreshes its summary too.
        const key = trackedKey(next.kind, next.id);
        setTracked((current) => {
          if (!current.some((thread) => thread.key === key)) return current;
          const updated = applyTrackedRefresh(current, key, fresh, Date.now());
          if (!preview) saveTrackedThreads(updated);
          return updated;
        });
      } catch (err) {
        if (seq !== detailSeq.current) return;
        setEmails([]);
        setDetailError(err instanceof Error ? err.message : "Could not load HubSpot email.");
      } finally {
        if (seq === detailSeq.current) setLoadingDetail(false);
      }
    },
    [preview],
  );

  const selectedKey = selection ? trackedKey(selection.kind, selection.id) : null;
  const selectedTracked = selectedKey
    ? tracked.some((thread) => thread.key === selectedKey)
    : false;

  const toggleTrack = () => {
    if (!selection) return;
    if (selectedTracked && selectedKey) {
      persist(untrackThread(tracked, selectedKey));
    } else {
      persist(trackThread(tracked, selection, emails, Date.now()));
    }
  };

  const grouped = useMemo(() => {
    const groups: { kind: HubSpotTrackedKind; items: HubSpotRecord[] }[] = [
      { kind: "contact", items: records.filter((r) => r.kind === "contact") },
      { kind: "company", items: records.filter((r) => r.kind === "company") },
      { kind: "deal", items: records.filter((r) => r.kind === "deal") },
    ];
    return groups.filter((group) => group.items.length);
  }, [records]);

  const sortedTracked = useMemo(() => sortTrackedThreads(tracked), [tracked]);
  const needsSetup = !preview && (!hubspot.historyEnabled || !hubspot.apiConfigured);

  return (
    <section className="hubspot-page" aria-label="HubSpot Emails">
      <div className="hubspot-page-rail list-pane">
      <header className="hubspot-page-head list-header">
        <img className="hubspot-page-icon" src={hubspotIcon} alt="" aria-hidden />
        <div className="hubspot-page-title">
          <h1>HubSpot Emails</h1>
        </div>
        <button
          type="button"
          className="hubspot-page-refresh"
          disabled={refreshing || !tracked.length || needsSetup}
          onClick={() => void refreshTracked(tracked)}
        >
          <RefreshCw size={13} strokeWidth={2} aria-hidden className={refreshing ? "is-spinning" : undefined} />
          {refreshing ? "Refreshing…" : "Refresh tracked"}
        </button>
      </header>
      {needsSetup ? null : (
          <div className="hubspot-page-rail-scroll list-scroll">
            <label className="hubspot-page-search">
              <Search size={14} strokeWidth={2} aria-hidden />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search contacts, deals, email…"
                aria-label="Search HubSpot"
                autoFocus
              />
              {query ? (
                <button type="button" aria-label="Clear search" onClick={() => setQuery("")}>
                  <X size={13} strokeWidth={2} aria-hidden />
                </button>
              ) : null}
            </label>

            {query.trim().length >= 2 ? (
              <div className="hubspot-page-results" aria-live="polite">
                {searching ? <p className="hubspot-page-empty">Searching HubSpot…</p> : null}
                {searchError ? <p className="hubspot-page-error">{searchError}</p> : null}
                {!searching && !searchError && !grouped.length && !emailHits.length ? (
                  <p className="hubspot-page-empty">No HubSpot matches for “{query.trim()}”.</p>
                ) : null}
                {grouped.map((group) => (
                  <div key={group.kind} className="hubspot-page-group">
                    <span className="person-popover-kicker">{group.kind === "company" ? "Companies" : `${KIND_LABEL[group.kind]}s`}</span>
                    {group.items.map((record) => (
                      <button
                        key={`${record.kind}:${record.id}`}
                        type="button"
                        className={
                          selectedKey === trackedKey(record.kind, record.id)
                            ? "hubspot-page-row is-selected"
                            : "hubspot-page-row"
                        }
                        onClick={() =>
                          void openSelection({
                            kind: record.kind,
                            id: record.id,
                            title: record.name,
                            subtitle: record.subtitle,
                          })
                        }
                      >
                        <span className="hubspot-page-row-main">
                          <span className="hubspot-page-row-title">{record.name}</span>
                          <span className="hubspot-page-row-sub">{record.subtitle}</span>
                        </span>
                        <span className="contact-page-link-badge is-hubspot">{KIND_LABEL[record.kind]}</span>
                      </button>
                    ))}
                  </div>
                ))}
                {emailHits.length ? (
                  <div className="hubspot-page-group">
                    <span className="person-popover-kicker">Emails</span>
                    {emailHits.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={
                          selectedKey === trackedKey("email", item.id)
                            ? "hubspot-page-row is-selected"
                            : "hubspot-page-row"
                        }
                        onClick={() =>
                          void openSelection({
                            kind: "email",
                            id: item.id,
                            title: item.subject || "(no subject)",
                            subtitle: item.from || item.to.join(", "),
                          })
                        }
                      >
                        <span className="hubspot-page-row-main">
                          <span className="hubspot-page-row-title">{item.subject || "(no subject)"}</span>
                          <span className="hubspot-page-row-sub">
                            {item.direction === "inbound"
                              ? `From ${item.from}`
                              : `To ${item.to.join(", ")}`}
                            {item.timestamp
                              ? ` · ${relativeDayLabel(new Date(item.timestamp).toISOString())}`
                              : ""}
                          </span>
                        </span>
                        <span className="contact-page-link-badge is-hubspot">Email</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="hubspot-page-tracked">
              <span className="person-popover-kicker">Tracked threads</span>
              {refreshNote ? <p className="hubspot-page-error">{refreshNote}</p> : null}
              {!sortedTracked.length ? (
                <p className="hubspot-page-empty">
                  Nothing tracked yet. Search above, open a contact, deal, or email thread, then
                  hit Track — its latest activity will stay here and refresh when you open this
                  page.
                </p>
              ) : (
                sortedTracked.map((thread) => (
                  <div
                    key={thread.key}
                    className={
                      selectedKey === thread.key
                        ? "hubspot-page-row is-selected has-untrack"
                        : "hubspot-page-row has-untrack"
                    }
                  >
                    <button
                      type="button"
                      className="hubspot-page-row-open"
                      onClick={() =>
                        void openSelection({
                          kind: thread.kind,
                          id: thread.id,
                          title: thread.title,
                          subtitle: thread.subtitle,
                        })
                      }
                    >
                      <span className="hubspot-page-row-main">
                        <span className="hubspot-page-row-title">{thread.title}</span>
                        <span className="hubspot-page-row-sub">
                          {thread.latestSubject || thread.subtitle || KIND_LABEL[thread.kind]}
                        </span>
                        <span className="hubspot-page-row-sub">
                          {thread.emailCount
                            ? `${thread.emailCount} email${thread.emailCount === 1 ? "" : "s"}`
                            : "No email yet"}
                          {thread.lastActivityAt
                            ? ` · ${relativeDayLabel(new Date(thread.lastActivityAt).toISOString())}`
                            : ""}
                        </span>
                      </span>
                      <span className="contact-page-link-badge is-hubspot">{KIND_LABEL[thread.kind]}</span>
                    </button>
                    <button
                      type="button"
                      className="hubspot-page-untrack"
                      aria-label={`Untrack ${thread.title}`}
                      title="Untrack"
                      onClick={() => persist(untrackThread(tracked, thread.key))}
                    >
                      <X size={13} strokeWidth={2} aria-hidden />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
      )}
      </div>
      {needsSetup ? (
        <div className="hubspot-page-detail hubspot-page-setup-pane">
        <div className="hubspot-page-setup">
          <p>
            {!hubspot.historyEnabled
              ? "CRM email search & history is off. Turn it on in Settings → Plugins → HubSpot — it’s independent of BCC tracking, so either can be on without the other."
              : "Add a HubSpot private app token in Settings → Plugins → HubSpot to search CRM email. The sales-email-read scope is needed to read bodies."}
          </p>
          <p className="hubspot-page-warning">
            Heads up: the private app token is a workspace credential. Anyone with it can read
            logged email across the portal, including teammates’ — broader than their own HubSpot
            login may allow. Only turn this on if that visibility is intended.
          </p>
          <button
            type="button"
            className="primary-chip"
            onClick={() => actions().openSettings("integrations")}
          >
            Open HubSpot settings
          </button>
        </div>
        </div>
      ) : (
          <div className="hubspot-page-detail">
            {!selection ? (
              <div className="hubspot-page-detail-empty">
                <p>Search HubSpot or pick a tracked thread to read its email here, read-only.</p>
              </div>
            ) : (
              <>
                <header className="hubspot-page-detail-head">
                  <div>
                    <span className="person-popover-kicker">
                      {KIND_LABEL[selection.kind]} · read-only
                    </span>
                    <h2>{selection.title}</h2>
                    {selection.subtitle ? <p>{selection.subtitle}</p> : null}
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
                      onClick={() => void openSelection(selection)}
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
                {loadingDetail ? (
                  <p className="hubspot-page-empty">Loading HubSpot email…</p>
                ) : detailError ? (
                  <p className="hubspot-page-error">{detailError}</p>
                ) : !emails.length ? (
                  <p className="hubspot-page-empty">No HubSpot email on this {KIND_LABEL[selection.kind].toLowerCase()} yet.</p>
                ) : (
                  <ul className="contact-page-threads hubspot-page-emails">
                    {emails.map((item) => {
                      const open = openEmailId === item.id;
                      return (
                        <li key={item.id} className="contact-page-crm-item">
                          <button
                            type="button"
                            className="contact-page-thread"
                            aria-expanded={open}
                            onClick={() => setOpenEmailId(open ? null : item.id)}
                          >
                            <span className="contact-page-thread-main">
                              <span className="contact-page-thread-subject">
                                {item.subject || "(no subject)"}
                              </span>
                              <span className="contact-page-thread-preview">
                                {item.direction === "inbound"
                                  ? `From ${item.from}`
                                  : item.direction === "outbound"
                                    ? `To ${item.to.join(", ")}`
                                    : item.from || item.to.join(", ")}
                                {item.attachmentCount
                                  ? ` · ${item.attachmentCount} attachment${item.attachmentCount === 1 ? "" : "s"}`
                                  : ""}
                              </span>
                            </span>
                            <span className="contact-page-thread-meta">
                              <span className="contact-page-link-badge is-hubspot">HubSpot</span>
                              {item.timestamp
                                ? relativeDayLabel(new Date(item.timestamp).toISOString())
                                : ""}
                            </span>
                          </button>
                          {open ? (
                            <div className="contact-page-crm-body">
                              {item.redacted ? (
                                <p className="contact-page-empty">
                                  HubSpot withheld this body. Add the sales-email-read scope to
                                  the private app to read it here.
                                </p>
                              ) : item.html ? (
                                <RawHtmlViewer html={item.html} variant="inline" />
                              ) : (
                                <pre className="contact-page-crm-text">{item.text}</pre>
                              )}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </div>
      )}
    </section>
  );
}
