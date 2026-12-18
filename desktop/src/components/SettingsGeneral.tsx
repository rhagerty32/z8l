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
  MODIFIED_SEND_ACTIONS,
  useAppPrefs,
  WAITING_DISMISS_CONTROLS,
} from "../appPrefs";
import { sendTestNotification } from "../mailNotifications";
import { conversationTitle } from "../format";
import { desktopAPI } from "../desktopApi";
import { defaultInboxNav } from "../inboxSort";
import { settingsFindId } from "../settingsKeyboard";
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
    const input = paneRef.current?.closest(".settings-modal")?.querySelector<HTMLInputElement>(".settings-modal-filter input");
    if (!input) return;
    const onInput = () => {
      if (input.value.trim()) setPage(null);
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
          <p>Notifications, mutes, and mailboxes.</p>
        </div>
      </header>
      <div ref={generalBodyRef} className="settings-body settings-general-body">
        <GeneralSection
          kicker="Notifications"
          note="Your own sends are skipped. With this on, a background watcher still banners after you quit, including ⌘Q, about once a minute. macOS may ask you to allow the login item. Send a test banner here. The first run should prompt for permission in System Settings."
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

        <GeneralSection
          kicker="Modified send"
          note="⇧⌘↵ sends, then runs this action. ⌘↵ still sends the draft. The default is Send with review."
          extra={
            <ReviewFieldMenu
              className="is-settings"
              label="Modified send"
              showLabel={false}
              value={prefs.modifiedSend}
              options={MODIFIED_SEND_ACTIONS.map((option) => ({
                id: option.id,
                label: option.title,
                detail: option.detail,
              }))}
              onChange={(id) => {
                const choice = MODIFIED_SEND_ACTIONS.find((option) => option.id === id);
                if (choice) patchAppPrefs({ modifiedSend: choice.id });
              }}
            />
          }
        />

        <GeneralSection
          kicker="Compose"
          note="An @ name adds that person to Cc. With this on, deleting that name removes them from Cc. A person who was already on Cc stays."
        >
          <ToggleRow
            label="Remove from Cc when the @ name is deleted"
            on={prefs.mentionDropCc}
            onChange={(on) => patchAppPrefs({ mentionDropCc: on })}
          />
        </GeneralSection>

        <DownloadFolderSetting />

        <LocalSearchSetting />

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
        />

        {prefs.waitingEnabled ? (
          <GeneralSection
            kicker="Done control"
            note="How you mark a waiting thread as not needing a reply."
            extra={
              <ReviewFieldMenu
                className="is-settings"
                label="Done control"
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
            }
          />
        ) : null}

        <GeneralSection
          kicker="Sent mailbox"
          note="Sent mail stays in the inbox by default, like a chat. Turn this on for a separate Sent folder."
          extra={
            <PrefSwitch
              label="Sent mailbox (legacy)"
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

function LocalSearchSetting() {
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
      kicker="Search"
      note={
        pref?.locked
          ? "Z8L_LOCAL_SEARCH is set, so this switch cannot change it."
          : "Search the mail already on this Mac, including by meaning. Turn this off to use Gmail search only."
      }
      extra={<PrefSwitch label="Local search" on={enabled} disabled={pref?.locked} onChange={(on) => void api.localSearch?.setEnabled?.(on).then(setPref)} />}
    />
  );
}

function DownloadFolderSetting() {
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

function ToggleRow({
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
