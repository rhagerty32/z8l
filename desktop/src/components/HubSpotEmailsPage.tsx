import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, BookmarkCheck, RefreshCw, Search, X } from "lucide-react";
import hubspotIcon from "../assets/hubspot.webp";
import { relativeDayLabel } from "../contactPageData";
import { desktopAPI, type CrmEmail, type HubSpotRecord, type HubSpotRecordDetail } from "../desktopApi";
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
import { groupCrmEmailThreads } from "../hubspotThreads";
import { actions } from "../store";
import { isUiPreviewEnv } from "../uiPreview";
import { CrmThreadList } from "./CrmThreads";
import { HubSpotRecordDetailSection } from "./HubSpotRecordDetail";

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

const SEARCH_TABS: { kind: HubSpotTrackedKind; label: string }[] = [
  { kind: "deal", label: "Deals" },
  { kind: "contact", label: "Contacts" },
  { kind: "company", label: "Companies" },
  { kind: "email", label: "Emails" },
];

/* UI-preview fixtures so the page can be screenshotted without a token.
   One RFQ-style chain (with duplicate engagements HubSpot commonly logs:
   the same Message-ID twice and a BCC/sync copy seconds later) plus a
   second, unrelated thread on the same deal. */
const PREVIEW_RFQ =
  "Request for Quote: Parking Access and Contract System Replacement (11593.2449730.BW-20270103) K Minnesota";
const PREVIEW_EMAILS: CrmEmail[] = [
  {
    source: "hubspot",
    id: "pe6",
    subject: `Re: ${PREVIEW_RFQ}`,
    text: [
      "Thanks for the revised quote. Our evaluation committee meets Thursday — can you hold pricing through the end of the month?",
      "",
      "Thanks,",
      "Dana Whitfield",
      "Procurement, University of Minnesota",
      "buyer@umn.edu",
      "",
      "On Tue, Dec 30, 2026 at 9:01 AM Ryan Hagerty <ryan@spotparking.com> wrote:",
      "> Dana — revised quote attached with the contract-system replacement phased over two summers, so no lot is ever fully offline.",
    ].join("\n"),
    html: "",
    direction: "inbound",
    from: "buyer@umn.edu",
    fromName: "Dana Whitfield",
    to: ["ryan@spotparking.com", "trystan@spotparking.com"],
    cc: ["info@eastlanebay.com"],
    timestamp: Date.now() - 3_600_000,
    redacted: false,
    attachmentCount: 1,
    attachments: [
      {
        id: "9001",
        filename: "umn-logo.png",
        byteCount: 18432,
        extension: "png",
        mimeType: "image/png",
        fileType: "IMG",
        width: 420,
        height: 120,
      },
    ],
    messageId: "<pe6@umn.edu>",
    inReplyTo: "<pe5@spotparking.com>",
  },
  {
    source: "hubspot",
    id: "pe5",
    subject: `Re: ${PREVIEW_RFQ}`,
    text: [
      "Dana — revised quote attached with the contract-system replacement phased over two summers, so no lot is ever fully offline.",
      "",
      "Best,",
      "Ryan Hagerty",
      "Spot Parking",
      "ryan@spotparking.com",
    ].join("\n"),
    html: "",
    direction: "outbound",
    from: "ryan@spotparking.com",
    fromName: "Ryan Hagerty",
    to: ["buyer@umn.edu"],
    cc: ["trystan@spotparking.com", "info@eastlanebay.com"],
    timestamp: Date.now() - 86_400_000,
    redacted: false,
    attachmentCount: 1,
    attachments: [
      {
        id: "9002",
        filename: "Spot_Parking_Minnesota_PARCS_Official_Quote.pdf",
        byteCount: 547136,
        extension: "pdf",
        mimeType: "application/pdf",
        fileType: "DOCUMENT",
      },
    ],
    messageId: "<pe5@spotparking.com>",
    inReplyTo: "<pe4@umn.edu>",
  },
  {
    // BCC/sync duplicate of pe5: same body, 40 seconds later, no Message-ID.
    source: "hubspot",
    id: "pe5-dup",
    subject: `Re: ${PREVIEW_RFQ}`,
    text: "Dana — revised quote attached with the contract-system replacement phased over two summers, so no lot is ever fully offline.",
    html: "",
    direction: "outbound",
    from: "ryan@spotparking.com",
    to: ["buyer@umn.edu"],
    cc: ["trystan@spotparking.com"],
    timestamp: Date.now() - 86_400_000 + 40_000,
    redacted: false,
    attachmentCount: 0,
  },
  {
    source: "hubspot",
    id: "pe4",
    subject: `Re: ${PREVIEW_RFQ}`,
    fromName: "Dana Whitfield",
    text: "Could you phase the replacement so the contract lots stay open during move-in?",
    html: "",
    direction: "inbound",
    from: "buyer@umn.edu",
    to: ["trystan@spotparking.com", "ryan@spotparking.com"],
    cc: [],
    timestamp: Date.now() - 2 * 86_400_000,
    redacted: false,
    attachmentCount: 0,
    messageId: "<pe4@umn.edu>",
  },
  {
    source: "hubspot",
    id: "pe3",
    subject: `Re: ${PREVIEW_RFQ}`,
    text: [
      "Sharing our response to the RFQ — access hardware, contract system, and install timeline are all in the attached packet.",
      "",
      "Best,",
      "Trystan Henry",
      "Spot Parking",
      "trystan@spotparking.com",
      "",
      "On Fri, Dec 25, 2026 at 8:14 AM Eastlane Bay <info@eastlanebay.com> wrote:",
      "> The University is requesting quotes for parking access and contract system replacement. Full scope and submission details are attached.",
    ].join("\n"),
    html: "",
    direction: "outbound",
    from: "trystan@spotparking.com",
    fromName: "Trystan Henry",
    to: ["info@eastlanebay.com", "buyer@umn.edu"],
    cc: ["ryan@spotparking.com"],
    timestamp: Date.now() - 4 * 86_400_000,
    redacted: false,
    attachmentCount: 2,
    attachments: [
      {
        id: "9003",
        filename: "PARCS Pricing Document.xlsx",
        byteCount: 233406,
        extension: "xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        fileType: "DOCUMENT",
      },
      {
        id: "9004",
        filename: "PARCS Master Summary Document.docx",
        byteCount: 1821202,
        extension: "docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        fileType: "DOCUMENT",
      },
    ],
    messageId: "<pe3@spotparking.com>",
  },
  {
    // Same Message-ID as pe3, logged again by mailbox sync.
    source: "hubspot",
    id: "pe3-dup",
    subject: `Re: ${PREVIEW_RFQ}`,
    text: "Sharing our response to the RFQ — access hardware, contract system, and install timeline are all in the attached packet.",
    html: "",
    direction: "outbound",
    from: "trystan@spotparking.com",
    to: ["info@eastlanebay.com"],
    cc: [],
    timestamp: Date.now() - 4 * 86_400_000,
    redacted: false,
    attachmentCount: 0,
    messageId: "<pe3@spotparking.com>",
  },
  {
    source: "hubspot",
    id: "pe2",
    subject: PREVIEW_RFQ,
    text: "The University is requesting quotes for parking access and contract system replacement. Full scope and submission details are attached.",
    html: "",
    direction: "inbound",
    from: "info@eastlanebay.com",
    to: ["trystan@spotparking.com"],
    cc: [],
    timestamp: Date.now() - 7 * 86_400_000,
    redacted: false,
    attachmentCount: 2,
    attachments: [
      {
        id: "9005",
        filename: "Vendor Q&A Consolidated (PARCS).xlsx",
        byteCount: 90256,
        extension: "xlsx",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        fileType: "DOCUMENT",
      },
      {
        id: "9006",
        filename: "image001.png",
        byteCount: 9216,
        extension: "png",
        mimeType: "image/png",
        fileType: "IMG",
        width: 180,
        height: 60,
      },
    ],
    messageId: "<pe2@eastlanebay.com>",
  },
  {
    source: "hubspot",
    id: "pe1",
    subject: "Q3 offsite — parking counts",
    text: "Maya — attached are the counts from the pilot lots. Happy to walk through them this week.",
    html: "",
    direction: "outbound",
    from: "ryan@spotparking.com",
    fromName: "Ryan Hagerty",
    to: ["maya@northline.co"],
    cc: [],
    timestamp: Date.now() - 9 * 86_400_000,
    redacted: false,
    attachmentCount: 0,
  },
];

const PREVIEW_DETAIL: HubSpotRecordDetail = {
  kind: "deal",
  id: "3",
  title: "University of Minnesota",
  subtitle: "Negotiation · $184,000",
  properties: [
    { label: "Amount", value: "$184,000" },
    { label: "Stage", value: "Negotiation" },
    { label: "Pipeline", value: "Sales Pipeline" },
    { label: "Close probability", value: "70%" },
    { label: "Close date", value: "Jan 30, 2027" },
    { label: "Owner", value: "Trystan Henry" },
    { label: "Last contacted", value: "Jan 1, 2027" },
    { label: "Created", value: "Dec 12, 2026" },
    {
      label: "Description",
      value:
        "Public RFP for parking access and contract system replacement across ~20,000 spaces and 17,000 access-controlled stalls in 36 facilities; 155 active lanes, 155 LPR cameras, 78 exit kiosks. Incumbent is Hub Technology; the quote came via broker Eastlane Bay, with Spot as their subcontractor.",
    },
  ],
  associations: [
    { kind: "contact", id: "4", name: "Jordan Lee", subtitle: "Ops Manager · jordan@northline.co" },
    { kind: "company", id: "5", name: "Northline", subtitle: "northline.co" },
    { kind: "ticket", id: "6", name: "Pilot lot signage", subtitle: "Waiting on contact" },
  ],
  activities: [
    {
      id: "a2",
      type: "call",
      timestamp: Date.now() - 7_200_000,
      title: "Call · OUTBOUND · COMPLETED · 24 min",
      body: "Walked through pilot counts. Jordan wants the updated quote before Friday and a signage timeline.",
    },
    {
      id: "a1",
      type: "note",
      timestamp: Date.now() - 172_800_000,
      title: "Note",
      body: "Budget approved for two pilot lots. Expansion depends on Q1 utilization.",
    },
  ],
  warnings: [],
};

function previewTracked(): HubSpotTrackedThread[] {
  const now = Date.now();
  return [
    {
      key: "deal:3",
      kind: "deal",
      id: "3",
      title: "University of Minnesota",
      subtitle: "$184,000 · Negotiation",
      trackedAt: now - 604_800_000,
      lastActivityAt: now - 3_600_000,
      emailCount: 6,
      latestSubject: `Re: ${PREVIEW_RFQ}`,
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
  const [query, setQuery] = useState(previewMode === "search" ? "minnesota" : "");
  const [searchTab, setSearchTab] = useState<HubSpotTrackedKind>("deal");
  const [records, setRecords] = useState<HubSpotRecord[]>([]);
  const [emailHits, setEmailHits] = useState<CrmEmail[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection | null>(
    previewMode === "detail"
      ? { kind: "deal", id: "3", title: "University of Minnesota", subtitle: "$184,000 \u00b7 Negotiation" }
      : null,
  );
  const [emails, setEmails] = useState<CrmEmail[]>(previewMode === "detail" ? PREVIEW_EMAILS : []);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [recordDetail, setRecordDetail] = useState<HubSpotRecordDetail | null>(
    previewMode === "detail" ? PREVIEW_DETAIL : null,
  );
  const [recordDetailError, setRecordDetailError] = useState<string | null>(null);
  const [focusEmailId, setFocusEmailId] = useState<string | null>(null);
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
      setFocusEmailId(next.kind === "email" ? next.id : null);
      setLoadingDetail(true);
      setDetailError(null);
      setRecordDetail(null);
      setRecordDetailError(null);
      const seq = ++detailSeq.current;
      if (next.kind !== "email") {
        const recordKind = next.kind;
        void (async () => {
          try {
            const detail = preview
              ? PREVIEW_DETAIL
              : await desktopAPI()?.hubspotRecordDetail?.(recordKind, next.id);
            if (seq !== detailSeq.current) return;
            if (detail) setRecordDetail(detail);
          } catch (err) {
            if (seq !== detailSeq.current) return;
            setRecordDetailError(
              err instanceof Error ? err.message : "Could not load HubSpot record detail.",
            );
          }
        })();
      }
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

  // Email search hits are engagements; the rail lists conversations, so
  // fold them into threads (HubSpot thread id / headers / subject chain)
  // exactly like the detail pane does.
  const emailThreads = useMemo(() => groupCrmEmailThreads(emailHits), [emailHits]);

  const searchCounts = useMemo<Record<HubSpotTrackedKind, number>>(
    () => ({
      deal: records.filter((r) => r.kind === "deal").length,
      contact: records.filter((r) => r.kind === "contact").length,
      company: records.filter((r) => r.kind === "company").length,
      email: emailThreads.length,
    }),
    [records, emailThreads],
  );
  const activeRecords = useMemo(
    () => (searchTab === "email" ? [] : records.filter((r) => r.kind === searchTab)),
    [records, searchTab],
  );
  const activeCount = searchTab === "email" ? emailThreads.length : activeRecords.length;

  const sortedTracked = useMemo(() => sortTrackedThreads(tracked), [tracked]);
  const threads = useMemo(() => groupCrmEmailThreads(emails), [emails]);
  const messageCount = threads.reduce((sum, thread) => sum + thread.messages.length, 0);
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
            <div className="hubspot-page-rail-tools">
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
                <div
                  className="pref-segment hubspot-search-tabs"
                  role="tablist"
                  aria-label="HubSpot search type"
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                    event.preventDefault();
                    const index = SEARCH_TABS.findIndex((tab) => tab.kind === searchTab);
                    const next =
                      SEARCH_TABS[
                        (index + (event.key === "ArrowRight" ? 1 : SEARCH_TABS.length - 1)) %
                          SEARCH_TABS.length
                      ]!;
                    setSearchTab(next.kind);
                    event.currentTarget
                      .querySelector<HTMLElement>(`[data-search-tab="${next.kind}"]`)
                      ?.focus();
                  }}
                >
                  {SEARCH_TABS.map((tab) => (
                    <button
                      key={tab.kind}
                      type="button"
                      role="tab"
                      data-search-tab={tab.kind}
                      aria-selected={searchTab === tab.kind}
                      tabIndex={searchTab === tab.kind ? 0 : -1}
                      className={
                        searchTab === tab.kind ? "hubspot-search-tab is-active" : "hubspot-search-tab"
                      }
                      onClick={() => setSearchTab(tab.kind)}
                    >
                      <span className="hubspot-search-tab-label">{tab.label}</span>
                      {!searching && !searchError ? (
                        <span className="hubspot-search-tab-count">{searchCounts[tab.kind]}</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {query.trim().length >= 2 ? (
              <div className="hubspot-page-results" aria-live="polite">
                {searching ? <p className="hubspot-page-empty">Searching HubSpot…</p> : null}
                {searchError ? <p className="hubspot-page-error">{searchError}</p> : null}
                {!searching && !searchError && !activeCount ? (
                  <p className="hubspot-page-empty">
                    No {SEARCH_TABS.find((tab) => tab.kind === searchTab)!.label.toLowerCase()}{" "}
                    match “{query.trim()}”.
                  </p>
                ) : null}
                {searchTab !== "email" ? (
                  <div className="hubspot-page-group">
                    {activeRecords.map((record) => (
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
                ) : (
                  <div className="hubspot-page-group">
                    {emailThreads.map((thread) => {
                      const latest = thread.messages[thread.messages.length - 1]!;
                      const isSelected =
                        selection?.kind === "email" &&
                        thread.messages.some((message) => message.id === selection.id);
                      return (
                        <button
                          key={thread.id}
                          type="button"
                          className={isSelected ? "hubspot-page-row is-selected" : "hubspot-page-row"}
                          onClick={() =>
                            void openSelection({
                              kind: "email",
                              id: latest.id,
                              title: thread.subject,
                              subtitle: thread.participants.join(", "),
                            })
                          }
                        >
                          <span className="hubspot-page-row-main">
                            <span className="hubspot-page-row-title">{thread.subject}</span>
                            <span className="hubspot-page-row-sub">
                              {thread.participants.slice(0, 3).join(", ")}
                              {thread.participants.length > 3
                                ? ` +${thread.participants.length - 3}`
                                : ""}
                            </span>
                            <span className="hubspot-page-row-sub">
                              {thread.messages.length} message
                              {thread.messages.length === 1 ? "" : "s"}
                              {thread.duplicateCount
                                ? ` · ${thread.duplicateCount} duplicate${thread.duplicateCount === 1 ? "" : "s"} folded`
                                : ""}
                              {thread.latestAt
                                ? ` · ${relativeDayLabel(new Date(thread.latestAt).toISOString())}`
                                : ""}
                            </span>
                          </span>
                          {thread.messages.length > 1 ? (
                            <span className="hubspot-search-tab-count">{thread.messages.length}</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}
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
                    {selection.subtitle && !/^\d+$/.test(selection.subtitle) ? (
                      <p>{selection.subtitle}</p>
                    ) : null}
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
                {selection.kind !== "email" && recordDetailError ? (
                  <p className="hubspot-page-error">{recordDetailError}</p>
                ) : null}
                {selection.kind !== "email" && recordDetail ? (
                  <HubSpotRecordDetailSection
                    detail={recordDetail}
                    onOpenAssociation={(association) => {
                      if (association.kind === "ticket") return;
                      void openSelection({
                        kind: association.kind,
                        id: association.id,
                        title: association.name,
                        subtitle: association.subtitle,
                      });
                    }}
                  />
                ) : null}
                {loadingDetail ? (
                  <p className="hubspot-page-empty">Loading HubSpot email…</p>
                ) : detailError ? (
                  <p className="hubspot-page-error">{detailError}</p>
                ) : !emails.length ? (
                  <p className="hubspot-page-empty">No HubSpot email on this {KIND_LABEL[selection.kind].toLowerCase()} yet.</p>
                ) : (
                  <>
                    <p className="hubspot-page-thread-summary">
                      {selection.kind !== "email" ? "Email · " : ""}
                      {threads.length} thread{threads.length === 1 ? "" : "s"} · {messageCount}{" "}
                      message{messageCount === 1 ? "" : "s"}
                      {emails.length > messageCount
                        ? ` · ${emails.length - messageCount} duplicate${emails.length - messageCount === 1 ? "" : "s"} folded in`
                        : ""}
                    </p>
                    <CrmThreadList
                      key={selectedKey ?? "none"}
                      threads={threads}
                      focusEmailId={focusEmailId}
                    />
                  </>
                )}
              </>
            )}
          </div>
      )}
    </section>
  );
}
