import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronLeft, ChevronRight, Cpu, Eye, KeyRound, MessagesSquare, Search } from "lucide-react";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { desktopAPI, type PluginKeySyncStatus } from "../desktopApi";
import { pluginKeySyncPreview } from "../pluginKeySyncPreview";
import { pluginKeySyncView } from "../pluginKeySyncView";
import {
  getSettingsTarget,
  labsPageForTarget,
  subscribeSettingsTarget,
  type LabsPage,
} from "../settingsKeyboard";
import { AppleIntelligenceSetting, GeneralSection, PrefSwitch } from "./SettingsGeneral";
import { useSettingsSubpage } from "../settingsSubpage";
import { SettingsPluginKeySync } from "./SettingsPluginKeySync";
import { setTypingSimulation, useTypingSimulation } from "../typingSimulation";

const PAGE_COPY: Record<LabsPage, { title: string; detail: string; pageDetail: string }> = {
  ai: {
    title: "On-device AI",
    detail: "Dictation, drafted replies, suggestions, and summaries — on this Mac.",
    pageDetail: "Runs entirely on this Mac.",
  },
  search: {
    title: "Larger search model",
    detail: "Better search by meaning, from a bigger model that runs on this Mac.",
    pageDetail: "Slightly better results when you search by meaning.",
  },
  keys: {
    title: "Sync plugin keys",
    detail: "Keep plugin keys in sync across your devices. Only those devices can read them.",
    pageDetail: "End-to-end encrypted between your devices.",
  },
  composer: {
    title: "Composer during preview",
    detail: "Keep the composer in view over attachment previews.",
    pageDetail: "The composer stays visible while you preview an attachment.",
  },
  typing: {
    title: "Live typing",
    detail: "See opted-in participants’ replies as they’re written.",
    pageDetail: "Off by default. Everyone who sees it opted in.",
  },
};

/**
 * Settings › Labs. A hub: each experiment is a row, and clicking it opens a
 * full page for that experiment (macOS Settings style). A settings search
 * that lands on a Labs row drills straight into its page.
 */
export function SettingsLabs() {
  const prefs = useAppPrefs();
  const simulationOn = useTypingSimulation();
  const [page, setPage] = useSettingsSubpage<LabsPage>("labs");
  const [keyStatus, setKeyStatus] = useState<PluginKeySyncStatus | null>(null);
  const targetId = useSyncExternalStore(subscribeSettingsTarget, getSettingsTarget, () => null);
  const openedBySearch = useRef(false);
  const rowRefs = useRef(new Map<LabsPage, HTMLButtonElement>());
  const backRef = useRef<HTMLButtonElement>(null);
  const restoreRow = useRef<LabsPage | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const hubScroll = useRef(0);

  // Search drill-in: a target inside Labs opens its page before paint, so the
  // modal's scroll/highlight reveal finds the row. Clearing the search
  // returns to the hub; a page opened by hand stays put.
  useLayoutEffect(() => {
    const target = labsPageForTarget(targetId);
    if (target) {
      openedBySearch.current = true;
      setPage(target);
    } else if (!targetId && openedBySearch.current) {
      openedBySearch.current = false;
      setPage(null);
    }
  }, [targetId]);

  // Hub status pill for plugin key sync; refetched on return from its page.
  useEffect(() => {
    if (page !== null) return;
    const preview = import.meta.env.Z8L_UI_PREVIEW === true;
    const status = preview ? pluginKeySyncPreview.status : desktopAPI()?.pluginKeySyncStatus;
    let live = true;
    void status?.()
      .then((next) => {
        if (live) setKeyStatus(next);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [page]);

  const openPage = (next: LabsPage) => {
    openedBySearch.current = false;
    hubScroll.current = bodyRef.current?.scrollTop ?? hubScroll.current;
    restoreRow.current = next;
    setPage(next);
  };

  const closePage = () => {
    openedBySearch.current = false;
    setPage(null);
  };

  // Focus the back button on drill-in (by hand only — search owns focus),
  // and hand focus back to the row on return.
  useLayoutEffect(() => {
    if (page && restoreRow.current === page) backRef.current?.focus({ preventScroll: true });
    if (!page) {
      // Back from a Labs page lands where the hub was, not at the top.
      if (bodyRef.current) bodyRef.current.scrollTop = hubScroll.current;
      if (restoreRow.current) {
        rowRefs.current.get(restoreRow.current)?.focus({ preventScroll: true });
        restoreRow.current = null;
      }
    }
  }, [page]);

  useEffect(() => {
    if (!page) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key !== "Escape") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const root = backRef.current?.closest(".settings-labs");
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!root || !target || !root.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      closePage();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [page]);

  if (page) {
    const copy = PAGE_COPY[page];
    return (
      <div className="settings-general settings-labs is-subpage">
        <header className="settings-header">
          <div>
            <button ref={backRef} type="button" className="settings-page-back" onClick={closePage}>
              <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
              Labs
            </button>
            <h2>{copy.title}</h2>
            <p>{copy.pageDetail}</p>
          </div>
        </header>
        <div className="settings-body settings-general-body">
          {page === "ai" ? <AppleIntelligenceSetting /> : null}
          {page === "search" ? (
            <GeneralSection
              kicker="Larger search model"
              note="Turning it on downloads about 81 MB (about 110 MB on disk), then re-indexes your mail in the background — meaning-based results return gradually as that runs, alongside exact-word matches. Turning it off switches back the same way."
              extra={
                <PrefSwitch
                  label="Larger search model"
                  on={prefs.labsLargerSearchModel}
                  onChange={(on) => patchAppPrefs({ labsLargerSearchModel: on })}
                />
              }
            />
          ) : null}
          {page === "keys" ? <SettingsPluginKeySync /> : null}
          {page === "typing" ? (
            <>
              <GeneralSection
                kicker="Live typing"
                note="In any thread, opted-in participants see each other’s replies live, formatting included. Bcc never sees it. Pause any thread from the composer. Nothing is saved."
                extra={
                  <PrefSwitch
                    label="Live typing"
                    on={prefs.liveTyping}
                    onChange={(on) => patchAppPrefs({ liveTyping: on })}
                  />
                }
              />
              {import.meta.env.DEV ? (
                <GeneralSection
                  kicker="Dev simulation"
                  note="Fake two typists in the open thread, labeled (simulated), on this Mac only. For a real test, enable Live typing on a second copy signed into another participant and open the same thread."
                  extra={
                    <PrefSwitch
                      label="Simulate typists"
                      on={simulationOn}
                      onChange={(on) => {
                        if (on) patchAppPrefs({ liveTyping: true });
                        setTypingSimulation(on);
                      }}
                    />
                  }
                />
              ) : null}
            </>
          ) : null}
          {page === "composer" ? (
            <GeneralSection
              kicker="Composer during preview"
              note="Keep composer and summary visible over attachment previews. Off dims them under the preview."
              extra={
                <PrefSwitch
                  label="Composer during preview"
                  on={prefs.composerDuringPreview}
                  onChange={(on) => patchAppPrefs({ composerDuringPreview: on })}
                />
              }
            />
          ) : null}
        </div>
      </div>
    );
  }

  const keyBadge = pluginKeySyncView(keyStatus, false);
  const rows: {
    id: LabsPage;
    icon: typeof Search;
    status: string;
    statusOn: boolean;
  }[] = [
    {
      id: "ai",
      icon: Cpu,
      status: prefs.appleIntelligence.enabled ? "On" : "Off",
      statusOn: prefs.appleIntelligence.enabled,
    },
    {
      id: "search",
      icon: Search,
      status: prefs.labsLargerSearchModel ? "On" : "Off",
      statusOn: prefs.labsLargerSearchModel,
    },
    {
      id: "keys",
      icon: KeyRound,
      status: keyBadge.badge,
      statusOn: keyBadge.badgeTone === "connected",
    },
    {
      id: "composer",
      icon: Eye,
      status: prefs.composerDuringPreview ? "On" : "Off",
      statusOn: prefs.composerDuringPreview,
    },
    {
      id: "typing",
      icon: MessagesSquare,
      status: prefs.liveTyping ? "On" : "Off",
      statusOn: prefs.liveTyping,
    },
  ];

  return (
    <div className="settings-general settings-labs">
      <header className="settings-header">
        <div>
          <h2>Labs</h2>
          <p>Experiments. Off until you turn them on, and safe to turn back off.</p>
        </div>
      </header>
      <div ref={bodyRef} className="settings-body settings-general-body">
        <div className="labs-group">
          {rows.map((row) => {
            const Icon = row.icon;
            const copy = PAGE_COPY[row.id];
            return (
              <button
                key={row.id}
                ref={(el) => {
                  if (el) rowRefs.current.set(row.id, el);
                  else rowRefs.current.delete(row.id);
                }}
                type="button"
                className="labs-row"
                onClick={() => openPage(row.id)}
              >
                <span className="labs-row-icon" aria-hidden>
                  <Icon size={16} strokeWidth={1.75} />
                </span>
                <span className="labs-row-copy">
                  <strong>{copy.title}</strong>
                  <span>{copy.detail}</span>
                </span>
                <span className={row.statusOn ? "labs-status is-on" : "labs-status"}>{row.status}</span>
                <ChevronRight size={15} strokeWidth={1.75} aria-hidden className="labs-row-chevron" />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
