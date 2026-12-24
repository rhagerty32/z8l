import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  addMutedSender,
  normalizedMuteRule,
  patchAppPrefs,
  removeMutedSender,
  requestDesktopNotifications,
  setThreadMuted,
  useAppPrefs,
  WAITING_DISMISS_CONTROLS,
} from "../appPrefs";
import { sendTestNotification } from "../mailNotifications";
import { conversationTitle } from "../format";
import { desktopAPI, type AppUpdateStatus, type DictationModelStatus } from "../desktopApi";
import { defaultInboxNav } from "../inboxSort";
import { settingsFindId, settingsFindsMatching, settingsFindUnfold } from "../settingsKeyboard";
import { version as appBuild } from "../../package.json";
import { isUiPreviewEnv, updatePreview } from "../uiPreview";
import { updateRowView } from "../updateRow";
import { ReviewFieldMenu } from "./ReviewBar";
import { stepPersonItem } from "../personPopoverNav";
import { actions, type AppState } from "../store";
import { normalizeEmail } from "../teamAlignment";
import { EmptyState } from "./EmptyState";

type GeneralList = "muted-threads" | "muted-senders";

function rowKey(list: GeneralList, id: string) {
  return `${list}:${id}`;
}

export function SettingsGeneral({ state }: { state: AppState }) {
  const prefs = useAppPrefs();
  const paneRef = useRef<HTMLDivElement>(null);
  const generalBodyRef = useRef<HTMLDivElement>(null);
  const generalScroll = useRef(0);
  const muteInputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const [page, setPage] = useState<GeneralList | null>(null);
  const [muteDraft, setMuteDraft] = useState("");
  const [focused, setFocused] = useState<{ list: GeneralList; id: string } | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const linkRefs = useRef(new Map<GeneralList, HTMLButtonElement>());
  const [notifyPermission, setNotifyPermission] = useState<NotificationPermission>(() =>
    desktopAPI()?.showNotification
      ? "default"
      : typeof Notification === "undefined"
        ? "denied"
        : Notification.permission,
  );
  const [notifyError, setNotifyError] = useState<string | null>(null);

  useEffect(() => {
    const api = desktopAPI();
    if (api?.notificationAccess) {
      void api.notificationAccess().then((access) => {
        if (access.permission) setNotifyPermission(access.permission);
        if (!access.supported) setNotifyPermission("denied");
      });
      return;
    }
    if (typeof Notification !== "undefined") setNotifyPermission(Notification.permission);
  }, [prefs.desktopNotificationsEnabled]);

  const selfEmails = state.account ? [state.account.email] : [];
  const mutedThreads = prefs.mutedThreadIDs.map((id) => {
    const conversation = state.conversations.find((item) => item.id === id);
    return {
      id,
      title: conversation
        ? conversationTitle(conversation, state.people, new Set(selfEmails.map(normalizeEmail)))
        : "Muted thread",
    };
  });
  const listIds: Record<GeneralList, string[]> = {
    "muted-threads": mutedThreads.map((item) => item.id),
    "muted-senders": prefs.mutedSenders,
  };

  const drafting = muteDraft.trim().length > 0;

  const focusRow = (list: GeneralList, id: string | undefined) => {
    if (!id) return;
    setFocused({ list, id });
    const row = rowRefs.current.get(rowKey(list, id));
    const target = row?.querySelector<HTMLElement>("[data-general-control='action']");
    target?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  };

  const activateRow = (row: HTMLElement | null) => {
    const action = row?.querySelector<HTMLButtonElement>("[data-general-control='action']:not([disabled])");
    action?.click();
  };

  const restoreLink = useRef<GeneralList | null>(null);
  const openMutePage = (next: GeneralList) => {
    generalScroll.current = generalBodyRef.current?.scrollTop ?? generalScroll.current;
    setFocused(null);
    setPage(next);
  };
  const closePage = useCallback(() => {
    restoreLink.current = page;
    setMuteDraft("");
    setFocused(null);
    setPage(null);
  }, [page]);

  useLayoutEffect(() => {
    if (page) {
      backRef.current?.focus({ preventScroll: true });
      return;
    }
    const body = generalBodyRef.current;
    const list = restoreLink.current;
    if (list) {
      restoreLink.current = null;
      linkRefs.current.get(list)?.focus({ preventScroll: true });
    }
    if (body) body.scrollTop = generalScroll.current;
  }, [page]);

  useEffect(() => {
    const onUnfold = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (detail === "muted-threads" || detail === "muted-senders") setPage(detail);
    };
    window.addEventListener("z8l-settings-unfold", onUnfold);
    return () => window.removeEventListener("z8l-settings-unfold", onUnfold);
  }, []);

  useEffect(() => {
    const input = paneRef.current?.closest(".settings-modal")?.querySelector<HTMLInputElement>(".settings-modal-filter input");
    if (!input) return;
    const onInput = () => {
      const hits = settingsFindsMatching(input.value);
      const unfold = hits[0] ? settingsFindUnfold(hits[0]) : null;
      if (unfold) setPage(unfold);
      else if (input.value.trim()) setPage(null);
    };
    input.addEventListener("input", onInput);
    return () => input.removeEventListener("input", onInput);
  }, []);

  useEffect(() => {
    if (!page && !drafting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target || !paneRef.current?.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (drafting) {
        setMuteDraft("");
        queueMicrotask(() => muteInputRef.current?.focus({ preventScroll: true }));
        return;
      }
      closePage();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [closePage, drafting, page]);

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.nativeEvent.isComposing || event.key === "Process") return;

    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target) return;
    const inRow = target.closest<HTMLElement>("[data-general-id]");
    const inAdd = target.closest<HTMLElement>("[data-general-add]");
    const typing = Boolean(target.closest("input, textarea"));

    if ((event.key === "Backspace" || event.key === "Delete") && inRow && !typing) {
      event.preventDefault();
      event.stopPropagation();
      activateRow(inRow);
      return;
    }

    if ((event.key === "Enter" || event.key === " ") && inRow && !typing && target.dataset.generalControl !== "action") {
      event.preventDefault();
      event.stopPropagation();
      activateRow(inRow);
      return;
    }

    if (
      event.key !== "ArrowDown" &&
      event.key !== "ArrowUp" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return;
    }

    const list = (inRow?.dataset.generalList ?? inAdd?.dataset.generalAdd) as GeneralList | undefined;
    if (!list) return;
    const ids = listIds[list];
    if (!ids.length) return;

    event.preventDefault();
    event.stopPropagation();

    if (!inRow) {
      focusRow(list, event.key === "ArrowUp" || event.key === "End" ? ids[ids.length - 1] : ids[0]);
      return;
    }

    const currentId = inRow.dataset.generalId ?? (focused?.list === list ? focused.id : null);
    const current = currentId ? ids.indexOf(currentId) : -1;
    focusRow(list, ids[stepPersonItem(ids.length, current, event.key)]);
  };

  return (
    <div
      ref={paneRef}
      className={["settings-general", drafting ? "is-editing" : "", page ? "is-subpage" : ""].filter(Boolean).join(" ")}
      onKeyDown={onPaneKeyDown}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setFocused(null);
      }}
    >
      <div className="settings-general-main" hidden={page !== null}>
      <header className="settings-header">
        <div>
          <h2>General</h2>
          <p>Notifications, waiting, mutes, automation, and updates.</p>
        </div>
      </header>
      <div ref={generalBodyRef} className="settings-body settings-general-body">
        <GeneralSection
          kicker="Notifications"
          note="Your own sends are skipped. Banners keep arriving after you quit, about once a minute; macOS may ask you to allow the login item."
          extra={
            prefs.desktopNotificationsEnabled ? (
              <button
                className="ghost-chip"
                type="button"
                onClick={() => {
                  void sendTestNotification().then((result) => {
                    setNotifyPermission(result.permission);
                    setNotifyError(result.error ?? null);
                  });
                }}
              >
                Send test notification
              </button>
            ) : null
          }
        >
          <div className="pref-control-stack">
            <ToggleRow
              label="Desktop notifications"
              on={prefs.desktopNotificationsEnabled}
              onChange={async (on) => {
                patchAppPrefs({ desktopNotificationsEnabled: on });
                if (on) {
                  setNotifyError(null);
                  const permission = await requestDesktopNotifications();
                  setNotifyPermission(permission);
                }
              }}
            />
            <ToggleRow
              label="Unread count on Dock"
              on={prefs.dockUnreadBadge}
              onChange={(on) => patchAppPrefs({ dockUnreadBadge: on })}
            />
          </div>
          {prefs.desktopNotificationsEnabled && (notifyError || notifyPermission === "denied") ? (
            <p className="general-settings-status is-warn">
              {notifyError ?? "Notifications are blocked. Allow z8l in System Settings → Notifications, then try again."}
            </p>
          ) : null}
        </GeneralSection>

<SettingsGroupHead title="Automation" />

        <GeneralSection kicker="Mutes" note="Muted threads and muted senders never banner.">
          <div className="general-mute-links">
            <button
              type="button"
              className="general-mute-link"
              data-settings-find={settingsFindId("Muted threads")}
              ref={(el) => {
                if (el) linkRefs.current.set("muted-threads", el);
                else linkRefs.current.delete("muted-threads");
              }}
              onClick={() => openMutePage("muted-threads")}
            >
              <span className="general-mute-link-copy">
                <strong>Muted threads</strong>
                <span>{muteLinkDetail(mutedThreads.length, "thread", "threads")}</span>
              </span>
              <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
            </button>
            <button
              type="button"
              className="general-mute-link"
              data-settings-find={settingsFindId("Muted senders")}
              ref={(el) => {
                if (el) linkRefs.current.set("muted-senders", el);
                else linkRefs.current.delete("muted-senders");
              }}
              onClick={() => openMutePage("muted-senders")}
            >
              <span className="general-mute-link-copy">
                <strong>Muted senders</strong>
                <span>{muteLinkDetail(prefs.mutedSenders.length, "sender", "senders")}</span>
              </span>
              <ChevronRight size={14} strokeWidth={1.75} aria-hidden />
            </button>
          </div>
        </GeneralSection>

        <GeneralSection
          kicker="Waiting"
          note="Threads where you sent last and a reply would still be useful. Turn this off to hide the Waiting list and Done."
          extra={
            <PrefSwitch
              label="Waiting list"
              on={prefs.waitingEnabled}
              onChange={(on) => {
                patchAppPrefs({ waitingEnabled: on });
                if (!on && state.nav.kind === "waiting") {
                  actions().selectNav(defaultInboxNav(prefs.inboxSortMode));
                }
              }}
            />
          }
        >
          {prefs.waitingEnabled ? (
            <div className="pref-toggle-row">
              <span>Mark done with</span>
              <ReviewFieldMenu
                className="is-settings"
                label="Mark done with"
                showLabel={false}
                value={prefs.waitingDismissControl}
                options={WAITING_DISMISS_CONTROLS.map((option) => ({
                  id: option.id,
                  label: option.title,
                  detail: option.detail,
                }))}
                onChange={(id) => {
                  const choice = WAITING_DISMISS_CONTROLS.find((option) => option.id === id);
                  if (choice) patchAppPrefs({ waitingDismissControl: choice.id });
                }}
              />
            </div>
          ) : null}
        </GeneralSection>

        <GeneralSection
          kicker="Sign-in codes"
          note="Threads carrying a sign-in code archive themselves about 30 seconds after they land, once you have had a chance to copy the code. Only fresh, unread code mail counts, and a thread you have open waits until you move on. A notice offers Undo."
          extra={
            <PrefSwitch
              label="Auto-archive sign-in codes"
              on={prefs.otpAutoArchive}
              onChange={(on) => patchAppPrefs({ otpAutoArchive: on })}
            />
          }
        />

        <SettingsGroupHead title="Privacy" />

        <GeneralSection
          kicker="Crash reports"
          note="Off unless you turn it on. When on, z8l sends a report after a crash: app version, macOS version, the error and stack trace, the last ~50 log lines, and a random anonymous install ID. Email content, addresses, and subjects are scrubbed out before anything is sent. Reports are stored in Supabase and deleted after 90 days. Turning this off deletes queued reports."
          extra={
            <PrefSwitch
              label="Send crash reports"
              on={prefs.crashReportsEnabled}
              onChange={(on) => patchAppPrefs({ crashReportsEnabled: on })}
            />
          }
        />

        <GeneralSection
          kicker="Usage statistics"
          note="Off unless you turn it on. When on, z8l sends daily totals only: launches, time in app, emails sent and received, error counts, and per-plugin use counts, tied to the same anonymous install ID. No email addresses, subjects, content, thread IDs, recipients, or search queries — and nothing is counted while this is off. Stored in Supabase and deleted after 90 days. Turning this off deletes un-uploaded counts."
          extra={
            <PrefSwitch
              label="Share usage statistics"
              on={prefs.usageStatsEnabled}
              onChange={(on) => patchAppPrefs({ usageStatsEnabled: on })}
            />
          }
        />

        <GeneralSection
          kicker="Analytics & crash diagnostics"
          note="Off unless you turn it on. When on, z8l sends anonymous product events, performance timings, and scrubbed crash details. A masked session recording starts for 10% of sessions, or immediately after an error. Email addresses, subjects, message content, and raw thread URLs never leave this Mac. Nothing is sent while this is off."
          extra={
            <PrefSwitch
              label="Share analytics and crash diagnostics"
              on={prefs.posthogEnabled}
              onChange={(on) => patchAppPrefs({ posthogEnabled: on })}
            />
          }
        />

        <SettingsGroupHead title="Mailboxes" />

        <GeneralSection
          kicker="Separate Sent folder"
          note="Sent mail stays in the inbox by default, like a chat. Turn this on for a separate Sent folder."
          extra={
            <PrefSwitch
              label="Separate Sent folder"
              on={prefs.legacySentMailbox}
              onChange={(on) => {
                patchAppPrefs({ legacySentMailbox: on });
                if (!on && state.nav.kind === "mailbox" && state.nav.mailbox === "sent") {
                  actions().selectNav(defaultInboxNav(prefs.inboxSortMode));
                }
              }}
            />
          }
        />

        <DictationSetting />

        <UpdatesSection />

      </div>
      </div>
      {page ? (
        <MuteSettingsPage
          page={page}
          backRef={backRef}
          onBack={closePage}
          mutedThreads={mutedThreads}
          senders={prefs.mutedSenders}
          focused={focused}
          setFocused={setFocused}
          rowRefs={rowRefs}
          muteDraft={muteDraft}
          setMuteDraft={setMuteDraft}
          muteInputRef={muteInputRef}
        />
      ) : null}
    </div>
  );
}

function muteLinkDetail(count: number, singular: string, plural: string) {
  if (count === 0) return `No ${plural}`;
  if (count === 1) return `1 ${singular}`;
  return `${count} ${plural}`;
}

function MuteSettingsPage({
  page,
  backRef,
  onBack,
  mutedThreads,
  senders,
  focused,
  setFocused,
  rowRefs,
  muteDraft,
  setMuteDraft,
  muteInputRef,
}: {
  page: GeneralList;
  backRef: MutableRefObject<HTMLButtonElement | null>;
  onBack: () => void;
  mutedThreads: { id: string; title: string }[];
  senders: string[];
  focused: { list: GeneralList; id: string } | null;
  setFocused: (next: { list: GeneralList; id: string } | null) => void;
  rowRefs: MutableRefObject<Map<string, HTMLLIElement>>;
  muteDraft: string;
  setMuteDraft: (next: string) => void;
  muteInputRef: MutableRefObject<HTMLInputElement | null>;
}) {
  const threads = page === "muted-threads";
  const title = threads ? "Muted threads" : "Muted senders";
  const note = threads
    ? "Mute a thread from the inspector or its context menu. Muted threads stay unread but never banner."
    : "Mute an address or a whole domain with @company.com.";
  return (
    <>
      <header className="settings-header">
        <div>
          <button ref={backRef} type="button" className="settings-page-back" onClick={onBack}>
            <ChevronLeft size={14} strokeWidth={1.75} aria-hidden />
            General
          </button>
          <h2>{title}</h2>
          <p>{note}</p>
        </div>
      </header>
      <div className="settings-body settings-general-body" data-settings-find={settingsFindId(title)}>
        {threads ? (
          mutedThreads.length === 0 ? (
            <EmptyState title="No muted threads" detail="Mute from the inspector or a thread’s context menu." />
          ) : (
            <ul className="general-list">
              {mutedThreads.map((item) => (
                <GeneralListRow
                  key={item.id}
                  list="muted-threads"
                  id={item.id}
                  selected={focused?.list === "muted-threads" && focused.id === item.id}
                  rowRefs={rowRefs}
                  onFocus={() => setFocused({ list: "muted-threads", id: item.id })}
                  actionLabel="Unmute"
                  onAction={() => setThreadMuted(item.id, false)}
                >
                  <span className="general-list-title">{item.title}</span>
                </GeneralListRow>
              ))}
            </ul>
          )
        ) : (
          <>
            {senders.length === 0 ? (
              <EmptyState title="No muted senders" detail="Add an address or @domain below." />
            ) : (
              <ul className="general-list">
                {senders.map((rule) => (
                  <GeneralListRow
                    key={rule}
                    list="muted-senders"
                    id={rule}
                    selected={focused?.list === "muted-senders" && focused.id === rule}
                    rowRefs={rowRefs}
                    onFocus={() => setFocused({ list: "muted-senders", id: rule })}
                    actionLabel="Remove"
                    onAction={() => removeMutedSender(rule)}
                  >
                    <span className="general-list-title">{rule}</span>
                  </GeneralListRow>
                ))}
              </ul>
            )}
            <div className="pref-add-row general-add-row" data-general-add="muted-senders">
              <input
                ref={muteInputRef}
                value={muteDraft}
                onChange={(e) => setMuteDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    if (addMutedSender(muteDraft)) setMuteDraft("");
                  }
                }}
                placeholder="name@company.com or @company.com"
                aria-label="Mute sender or domain"
                spellCheck={false}
              />
              <button
                className="ghost-chip pref-add-action"
                type="button"
                disabled={normalizedMuteRule(muteDraft) == null}
                onClick={() => {
                  if (addMutedSender(muteDraft)) setMuteDraft("");
                }}
              >
                Mute
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

export function AppleIntelligenceSetting() {
  const prefs = useAppPrefs();
  const ai = prefs.appleIntelligence;
  const [status, setStatus] = useState<{ available: boolean; help: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void desktopAPI()
      ?.draftStatus?.()
      .then((next) => {
        if (!cancelled) setStatus(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const patch = (next: Partial<typeof ai>) =>
    patchAppPrefs({ appleIntelligence: { ...ai, ...next } });
  return (
    <GeneralSection
      kicker="Apple Intelligence"
      note={
        status && !status.available
          ? status.help
          : "On-device dictation, drafting, auto-fill suggestions, and summaries. Turn this off to stop all Apple Intelligence features in z8l."
      }
      extra={
        <PrefSwitch
          label="Apple Intelligence"
          on={ai.enabled}
          onChange={(on) => patch({ enabled: on })}
        />
      }
    >
      {ai.enabled ? (
        <div className="pref-control-stack">
          <ToggleRow
            label="Dictation"
            on={ai.dictation}
            onChange={(on) => patch({ dictation: on })}
          />
          <ToggleRow
            label="Drafted replies"
            on={ai.draftedReplies}
            onChange={(on) => patch({ draftedReplies: on })}
          />
          <ToggleRow
            label="Auto-fill suggestions"
            on={ai.replySuggestions}
            onChange={(on) => patch({ replySuggestions: on })}
          />
          <ToggleRow
            label="Summaries"
            on={ai.summaries}
            onChange={(on) => patch({ summaries: on })}
          />
        </div>
      ) : null}
    </GeneralSection>
  );
}

export function DictationSetting() {
  const api = desktopAPI();
  const [status, setStatus] = useState<DictationModelStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!api?.dictationModelStatus) return;
    let live = true;
    void api.dictationModelStatus().then((next) => {
      if (live) setStatus(next);
    });
    const cancel = api.onDictationModel?.((next) => {
      if (live) setStatus(next);
    });
    return () => {
      live = false;
      cancel?.();
    };
  }, [api]);

  if (!api?.dictationModelStatus) return null;

  const downloading = status?.state === "downloading" || status?.state === "verifying";
  const ready = status?.state === "ready";
  const fraction = status && status.totalBytes > 0 ? Math.min(1, status.bytesDownloaded / status.totalBytes) : null;

  async function act(kind: "download" | "remove" | "cancel") {
    if (!api) return;
    setBusy(true);
    try {
      if (kind === "download") setStatus(await api.dictationModelDownload?.() ?? status);
      if (kind === "remove") setStatus(await api.dictationModelRemove?.() ?? status);
      if (kind === "cancel") setStatus(await api.dictationModelCancel?.() ?? status);
    } finally {
      setBusy(false);
    }
  }

  return (
    <GeneralSection
      kicker="Dictation"
      note={
        status?.error
          ? status.error
          : ready
            ? "Parakeet TDT v3 runs on this Mac. Apple Speech stays available if the enhanced model cannot start."
            : "Dictation starts with Apple Speech. Download the enhanced on-device model when you want Parakeet TDT v3."
      }
      extra={
        downloading ? (
          <button className="ghost-chip" type="button" disabled={busy} onClick={() => void act("cancel")}>
            Cancel
          </button>
        ) : ready ? (
          <button className="ghost-chip" type="button" disabled={busy} onClick={() => void act("remove")}>
            Remove model
          </button>
        ) : (
          <button className="ghost-chip" type="button" disabled={busy} onClick={() => void act("download")}>
            Download enhanced dictation (~455 MB)
          </button>
        )
      }
    >
      <p className="general-settings-note">Active engine: {status?.engineLabel ?? "Apple Speech"}</p>
      {downloading ? (
        <>
          <p className="general-settings-note">{status?.downloadLabel ?? "Downloading enhanced dictation…"}</p>
          <div
            className={fraction == null ? "update-progress is-indeterminate" : "update-progress"}
            role="progressbar"
            aria-label="Enhanced dictation download"
            aria-valuemin={0}
            aria-valuemax={100}
            {...(fraction == null ? {} : { "aria-valuenow": Math.round(fraction * 100) })}
          >
            <span
              className="update-progress-fill"
              style={fraction == null ? undefined : { transform: `scaleX(${fraction})` }}
            />
          </div>
        </>
      ) : null}
    </GeneralSection>
  );
}

export function UpdatesSection() {
  const [status, setStatus] = useState<AppUpdateStatus | null>(() => updatePreview());
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const api = desktopAPI();
    let live = true;
    void api?.appVersion?.().then((info) => {
      if (live) setStatus((current) => current ?? info);
    });
    const cancel =
      api?.onUpdateStatus?.((next) => {
        setStatus(next);
        setPending(false);
      }) ?? (() => {});
    const preview = (event: Event) => {
      setStatus((event as CustomEvent<AppUpdateStatus>).detail);
      setPending(false);
    };
    if (isUiPreviewEnv()) window.addEventListener("z8l-preview-update", preview);
    return () => {
      live = false;
      cancel();
      if (isUiPreviewEnv()) window.removeEventListener("z8l-preview-update", preview);
    };
  }, []);

  const view = updateRowView(status, pending);
  const build = status?.current || appBuild;

  async function act() {
    const api = desktopAPI();
    if (view.button.disabled || !view.button.action) return;
    try {
      if (view.button.action === "install") {
        if (!api?.installUpdate) return;
        setStatus(await api.installUpdate());
        return;
      }
      if (!api?.checkForUpdates || !status?.packaged) return;
      setPending(true);
      setStatus(await api.checkForUpdates());
    } catch (err) {
      const message = err instanceof Error ? err.message : "Couldn't check for updates.";
      setStatus((current) => ({
        phase: "error",
        version: current?.version ?? "",
        current: current?.current ?? "",
        packaged: current?.packaged ?? true,
        message,
      }));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="general-settings-well" data-settings-find={settingsFindId("Updates")}>
      <div className="general-settings-section-head is-split">
        <div>
          <h3 className="general-settings-kicker">Updates</h3>
          <p className="account-build-number">Build {build}</p>
          <p className={view.warn ? "general-settings-note is-warn" : "general-settings-note"}>{view.note}</p>
        </div>
        <button
          className={view.button.primary ? "ghost-chip is-primary" : "ghost-chip"}
          type="button"
          disabled={view.button.disabled}
          onClick={() => void act()}
        >
          {view.button.label}
        </button>
      </div>
      {view.bar ? (
        <div
          className={view.bar.fraction === null ? "update-progress is-indeterminate" : "update-progress"}
          role="progressbar"
          aria-label={view.bar.label}
          aria-valuemin={0}
          aria-valuemax={100}
          {...(view.bar.fraction === null ? {} : { "aria-valuenow": Math.round(view.bar.fraction * 100) })}
        >
          <span
            className="update-progress-fill"
            style={view.bar.fraction === null ? undefined : { transform: `scaleX(${view.bar.fraction})` }}
          />
        </div>
      ) : null}
    </section>
  );
}

export function LocalSearchSetting() {
  const api = desktopAPI();
  const [pref, setPref] = useState<{ enabled: boolean; locked: boolean } | null>(null);
  useEffect(() => {
    if (!api?.localSearch?.status) return;
    void api.localSearch.status().then(setPref);
  }, [api]);
  if (!api?.localSearch?.setEnabled) return null;
  const enabled = pref?.enabled ?? true;
  return (
    <GeneralSection
      kicker="Local search"
      note={
        pref?.locked
          ? "Z8L_LOCAL_SEARCH is set, so this switch cannot change it."
          : "Search the mail already on this Mac, including by meaning. Turn this off to use Gmail search only."
      }
      extra={<PrefSwitch label="Local search" on={enabled} disabled={pref?.locked} onChange={(on) => void api.localSearch?.setEnabled?.(on).then(setPref)} />}
    />
  );
}

export function DownloadFolderSetting() {
  const api = desktopAPI();
  const [folder, setFolder] = useState<{ path: string; custom: boolean } | null>(null);
  useEffect(() => {
    if (!api?.downloadFolder) return;
    void api.downloadFolder().then(setFolder);
  }, [api]);
  if (!api?.chooseDownloadFolder) return null;
  return (
    <GeneralSection
      kicker="Downloads"
      note="Attachments save with their own filename. No save dialog."
      extra={
        <>
          {folder?.custom ? (
            <button className="ghost-chip" type="button" onClick={() => void api.resetDownloadFolder?.().then(setFolder)}>
              Use Downloads
            </button>
          ) : null}
          <button className="ghost-chip" type="button" onClick={() => void api.chooseDownloadFolder?.().then(setFolder)}>
            Choose folder
          </button>
        </>
      }
    >
      <p className="general-download-path" title={folder?.path}>
        {folder?.path ?? "Downloads"}
      </p>
    </GeneralSection>
  );
}

/** Divider label grouping related sections inside a settings tab. */
export function SettingsGroupHead({ title }: { title: string }) {
  return (
    <div className="settings-group-head" aria-hidden="true">
      <span>{title}</span>
    </div>
  );
}

export function GeneralSection({
  kicker,
  note,
  noteWarn,
  extra,
  children,
}: {
  kicker: string;
  note?: string;
  /** Draws the note in the warning color. */
  noteWarn?: boolean;
  extra?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="general-settings-well" data-settings-find={settingsFindId(kicker)}>
      <div className={extra ? "general-settings-section-head is-split" : "general-settings-section-head"}>
        <div>
          <h3 className="general-settings-kicker">{kicker}</h3>
          {note ? <p className={noteWarn ? "general-settings-note is-warn" : "general-settings-note"}>{note}</p> : null}
        </div>
        {extra}
      </div>
      {children}
    </section>
  );
}

function GeneralListRow({
  list,
  id,
  selected,
  rowRefs,
  onFocus,
  actionLabel,
  onAction,
  children,
}: {
  list: GeneralList;
  id: string;
  selected: boolean;
  rowRefs: MutableRefObject<Map<string, HTMLLIElement>>;
  onFocus: () => void;
  actionLabel: string;
  onAction: () => void;
  children: ReactNode;
}) {
  const key = rowKey(list, id);
  return (
    <li
      className={selected ? "general-list-row is-selected" : "general-list-row"}
      data-general-list={list}
      data-general-id={id}
      ref={(el) => {
        if (el) rowRefs.current.set(key, el);
        else rowRefs.current.delete(key);
      }}
    >
      {children}
      <button
        className="ghost-chip general-row-action"
        type="button"
        data-general-control="action"
        onFocus={onFocus}
        onClick={onAction}
      >
        {actionLabel}
      </button>
    </li>
  );
}

export function PrefSwitch({
  label,
  on,
  onChange,
  disabled,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      className={on ? "pref-switch is-on" : "pref-switch"}
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
    />
  );
}

export function ToggleRow({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="pref-toggle-row">
      <span>{label}</span>
      <PrefSwitch label={label} on={on} onChange={onChange} />
    </div>
  );
}
