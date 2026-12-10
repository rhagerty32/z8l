import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from "react";
import {
  addMutedSender,
  addTeamMember,
  normalizedMuteRule,
  patchAppPrefs,
  removeMutedSender,
  removeTeamMember,
  requestDesktopNotifications,
  setThreadMuted,
  useAppPrefs,
  THREAD_DOUBLE_CLICKS,
  WAITING_DISMISS_CONTROLS,
} from "../appPrefs";
import { sendTestNotification } from "../mailNotifications";
import { conversationTitle } from "../format";
import { desktopAPI, type AppUpdateStatus } from "../desktopApi";
import { isUiPreviewEnv, updatePreview } from "../uiPreview";
import { updateRowView } from "../updateRow";
import { initialsFrom } from "../person";
import { INBOX_SORT_MODES, defaultInboxNav, resolveNav } from "../inboxSort";
import { settingsFindId } from "../settingsKeyboard";
import { ReviewFieldMenu } from "./ReviewBar";
import { stepPersonItem } from "../personPopoverNav";
import { actions, type AppState } from "../store";
import type { InboxSortMode, Nav } from "../types";
import { domainOf, isValidEmail, normalizeEmail, workDomains } from "../teamAlignment";
import type { Person } from "../types";
import { Avatar } from "./Avatar";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { EmptyState } from "./EmptyState";
import { SettingsRowQuick } from "./SettingsRowQuick";

type GeneralList = "muted-threads" | "muted-senders" | "team-people";

function rowKey(list: GeneralList, id: string) {
  return `${list}:${id}`;
}

export function SettingsGeneral({ state }: { state: AppState }) {
  const prefs = useAppPrefs();
  const paneRef = useRef<HTMLDivElement>(null);
  const muteInputRef = useRef<HTMLInputElement>(null);
  const teamInputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const [muteDraft, setMuteDraft] = useState("");
  const [teamDraft, setTeamDraft] = useState("");
  const [teamStatus, setTeamStatus] = useState("");
  const [focused, setFocused] = useState<{ list: GeneralList; id: string } | null>(null);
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
  const domains = workDomains(selfEmails);
  const pending = pendingDomainTeamEmails(state, prefs.teamEmails, domains);
  const teamPeople = prefs.teamEmails.map((email) => personFor(state, email));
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
    "team-people": teamPeople.map((person) => person.email),
  };

  const drafting = muteDraft.trim().length > 0 || teamDraft.trim().length > 0;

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

  useEffect(() => {
    if (!drafting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!target || !paneRef.current?.contains(target)) return;
      event.preventDefault();
      event.stopPropagation();
      const inMute = Boolean(target.closest("[data-general-add='muted-senders']"));
      const inTeam = Boolean(target.closest("[data-general-add='team-people']"));
      if (inMute || (!inTeam && muteDraft.trim())) {
        setMuteDraft("");
        queueMicrotask(() => muteInputRef.current?.focus({ preventScroll: true }));
      }
      if (inTeam || (!inMute && teamDraft.trim())) {
        setTeamDraft("");
        setTeamStatus("");
        queueMicrotask(() => teamInputRef.current?.focus({ preventScroll: true }));
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [drafting, muteDraft, teamDraft]);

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
      className={drafting ? "settings-general is-editing" : "settings-general"}
      onKeyDown={onPaneKeyDown}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setFocused(null);
      }}
    >
      <header className="settings-header">
        <div>
          <h2>General</h2>
          <p>Inbox sort, notifications, updates, mutes, mailboxes, and who counts as your team.</p>
        </div>
      </header>
      <div className="settings-body settings-general-body">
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

        <DownloadFolderSetting />

        <LocalSearchSetting />

        <GeneralSection
          kicker="Muted threads"
          note="Mute a thread from the inspector or its context menu. Muted threads stay unread but never banner."
        >
          {mutedThreads.length === 0 ? (
            <EmptyState
              title="No muted threads"
              detail="Mute from the inspector or a thread’s context menu."
            />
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
          )}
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
          kicker="Muted senders"
          note="Mute an address or a whole domain with @company.com."
        >
          {prefs.mutedSenders.length === 0 ? (
            <EmptyState
              title="No muted senders"
              detail="Add an address or @domain below."
            />
          ) : (
            <ul className="general-list">
              {prefs.mutedSenders.map((rule) => (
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
        </GeneralSection>

        <GeneralSection
          kicker="Inbox sort"
          note="How the inbox is grouped."
          extra={
            <ReviewFieldMenu
              className="is-settings"
              label="Inbox sort"
              showLabel={false}
              value={prefs.inboxSortMode}
              options={INBOX_SORT_MODES.map((option) => ({
                id: option.id,
                label: option.title,
                detail: option.detail,
              }))}
              onChange={(id) => {
                if (id === "z8l" || id === "gmail") applyInboxSort(id, state.nav);
              }}
            />
          }
        />

        <GeneralSection
          kicker="Double-click a thread"
          note="Single click still opens the thread. This is the extra action on a second click."
          extra={
            <ReviewFieldMenu
              className="is-settings"
              label="Double-click a thread"
              showLabel={false}
              value={prefs.threadDoubleClick}
              options={THREAD_DOUBLE_CLICKS.map((option) => ({
                id: option.id,
                label: option.title,
                detail: option.detail,
              }))}
              onChange={(id) => {
                const choice = THREAD_DOUBLE_CLICKS.find((option) => option.id === id);
                if (choice) patchAppPrefs({ threadDoubleClick: choice.id });
              }}
            />
          }
        />

        <SettingsRowQuick />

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

        <GeneralSection
          kicker="Team members"
          note="In a thread with people outside the team, teammates sit on the right with you. If the thread is only your team, only you stay on the right."
        >
          {teamPeople.length === 0 ? (
            <EmptyState
              title="No teammates yet"
              detail="Add an email below. Work-domain people can be added in bulk."
              art={<EmptyIllustration name="teammates" />}
            />
          ) : (
            <ul className="general-list general-people">
              {teamPeople.map((person) => (
                <GeneralListRow
                  key={person.email}
                  list="team-people"
                  id={person.email}
                  selected={focused?.list === "team-people" && focused.id === person.email}
                  rowRefs={rowRefs}
                  onFocus={() => setFocused({ list: "team-people", id: person.email })}
                  actionLabel="Remove"
                  onAction={() => removeTeamMember(person.email)}
                >
                  <Avatar person={person} size={28} />
                  <div className="general-person-meta">
                    <strong>{person.name}</strong>
                    <span>{person.email}</span>
                  </div>
                </GeneralListRow>
              ))}
            </ul>
          )}
          <div className="pref-add-row general-add-row" data-general-add="team-people">
            <input
              ref={teamInputRef}
              value={teamDraft}
              onChange={(e) => setTeamDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  const result = addTeamMember(teamDraft, selfEmails);
                  applyTeamResult(result, setTeamDraft, setTeamStatus);
                }
              }}
              placeholder="name@company.com"
              aria-label="Add team member"
              spellCheck={false}
            />
            <button
              className="ghost-chip pref-add-action"
              type="button"
              disabled={!isValidEmail(teamDraft)}
              onClick={() => {
                const result = addTeamMember(teamDraft, selfEmails);
                applyTeamResult(result, setTeamDraft, setTeamStatus);
              }}
            >
              Add
            </button>
          </div>
          {domains.length > 0 ? (
            <button
              className="ghost-chip pref-action"
              type="button"
              disabled={pending.length === 0}
              onClick={() => {
                let added = 0;
                for (const email of pending) {
                  if (addTeamMember(email, selfEmails) === "added") added += 1;
                }
                const list = domains.join(", ");
                setTeamStatus(
                  added === 0
                    ? `Everyone on ${list} is already on the team.`
                    : added === 1
                      ? `Added 1 person from ${list}.`
                      : `Added ${added} people from ${list}.`,
                );
              }}
            >
              {pending.length === 0
                ? `Add everyone from ${domains.join(", ")}`
                : pending.length === 1
                  ? `Add 1 person from ${domains.join(", ")}`
                  : `Add ${pending.length} people from ${domains.join(", ")}`}
            </button>
          ) : (
            <p className="general-settings-status">
              Sign in with a work email to auto-add people on your domain. Gmail and other public inboxes are skipped.
            </p>
          )}
          {teamStatus ? <p className="general-settings-status">{teamStatus}</p> : null}
        </GeneralSection>

        <UpdatesSection />
      </div>
    </div>
  );
}

function UpdatesSection() {
  const [status, setStatus] = useState<AppUpdateStatus | null>(() => updatePreview());
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const api = desktopAPI();
    let live = true;
    void api?.appVersion?.().then((info) => {
      // A status event can beat this first read when Settings opens mid-download. Keep the newer one.
      if (live) setStatus((current) => current ?? info);
    });
    const cancel =
      api?.onUpdateStatus?.((next) => {
        setStatus(next);
        setPending(false);
      }) ?? (() => {});
    // UI preview only: the screenshot harness replays updater events as window events.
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
    <GeneralSection
      kicker="Updates"
      note={view.note}
      noteWarn={view.warn}
      extra={
        <button
          className={view.button.primary ? "ghost-chip is-primary" : "ghost-chip"}
          type="button"
          disabled={view.button.disabled}
          onClick={() => void act()}
        >
          {view.button.label}
        </button>
      }
    >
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
    </GeneralSection>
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

function applyInboxSort(mode: InboxSortMode, nav: Nav) {
  patchAppPrefs({ inboxSortMode: mode });
  if (nav.kind === "tab" || nav.kind === "z8l" || nav.kind === "unread") {
    actions().selectNav(resolveNav(nav, mode));
  }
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

function applyTeamResult(
  result: "added" | "self" | "invalid" | "exists",
  setDraft: (value: string) => void,
  setStatus: (value: string) => void,
) {
  if (result === "added" || result === "exists") {
    setDraft("");
    setStatus("");
    return;
  }
  if (result === "self") setStatus("That's one of your own accounts.");
  else setStatus("Enter a full email address.");
}

function pendingDomainTeamEmails(state: AppState, teamEmails: string[], domains: string[]): string[] {
  if (domains.length === 0) return [];
  const domainSet = new Set(domains);
  const selves = new Set(state.account ? [normalizeEmail(state.account.email)] : []);
  const team = new Set(teamEmails.map(normalizeEmail));
  return Object.keys(state.people)
    .map(normalizeEmail)
    .filter((email) => {
      const domain = domainOf(email);
      if (!domain || !domainSet.has(domain) || selves.has(email) || team.has(email)) return false;
      return true;
    })
    .sort();
}

function personFor(state: AppState, email: string): Person {
  const key = normalizeEmail(email);
  const found = state.people[key] ?? state.people[email];
  if (found) return found;
  return {
    name: email,
    email,
    initials: initialsFrom(email),
    color: "gray",
  };
}
