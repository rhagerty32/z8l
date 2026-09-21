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
  WAITING_DISMISS_CONTROLS,
} from "../appPrefs";
import { sendTestNotification } from "../mailNotifications";
import { conversationTitle } from "../format";
import { desktopAPI } from "../desktopApi";
import { initialsFrom } from "../person";
import { INBOX_SORT_MODES, defaultInboxNav, resolveNav } from "../inboxSort";
import { stepPersonItem } from "../personPopoverNav";
import { actions, conversationWaitingStatus, type AppState } from "../store";
import { clearWaitingDismiss, useWaitingDismissed, waitingDismissedIDs } from "../waiting";
import type { InboxSortMode, Nav } from "../types";
import { domainOf, isValidEmail, normalizeEmail, workDomains } from "../teamAlignment";
import type { Person } from "../types";
import type { ShortcutBinding } from "../shortcuts";
import { Avatar } from "./Avatar";
import { EmptyState } from "./EmptyState";
import { ShortcutKeys } from "./ShortcutHint";

const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const BACKSPACE_BINDING: ShortcutBinding = { key: "backspace" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const TAB_BINDING: ShortcutBinding = { key: "tab" };

type GeneralList = "muted-threads" | "waiting-done" | "muted-senders" | "team-people";

function rowKey(list: GeneralList, id: string) {
  return `${list}:${id}`;
}

export function SettingsGeneral({ state }: { state: AppState }) {
  const prefs = useAppPrefs();
  useWaitingDismissed();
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
    if (desktopAPI()?.showNotification) return;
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
  const dismissedThreads = waitingDismissedIDs()
    .map((id) => {
      const conversation = state.conversations.find((item) => item.id === id);
      if (!conversation || conversationWaitingStatus(conversation, state) !== "dismissed") return null;
      return {
        id,
        title: conversationTitle(conversation, state.people, new Set(selfEmails.map(normalizeEmail))),
      };
    })
    .filter((item): item is { id: string; title: string } => Boolean(item));

  const listIds: Record<GeneralList, string[]> = {
    "muted-threads": mutedThreads.map((item) => item.id),
    "waiting-done": dismissedThreads.map((item) => item.id),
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
          <p>Inbox sort, notifications, mutes, mailboxes, and who counts as your team.</p>
        </div>
      </header>
      <div className="settings-body settings-general-body">
        <GeneralSection
          kicker="Notifications"
          note="Your own sends are skipped. Remind me later can still banner after you quit. Send a test banner here. The first run should prompt for permission in System Settings."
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
          {prefs.desktopNotificationsEnabled ? (
            <button
              className="ghost-chip pref-action"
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
          ) : null}
          {prefs.desktopNotificationsEnabled && (notifyError || notifyPermission === "denied") ? (
            <p className="general-settings-status is-warn">
              {notifyError ?? "Notifications are blocked. Allow z8l in System Settings → Notifications, then try again."}
            </p>
          ) : null}
        </GeneralSection>

        <GeneralSection
          kicker="Muted threads"
          note="Mute a thread from the inspector or its context menu. Muted threads stay unread but never banner."
        >
          {mutedThreads.length === 0 ? (
            <EmptyState
              compact
              align="start"
              icon="snooze"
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
        >
          {prefs.waitingEnabled ? (
            <>
              <div className="general-settings-section-head">
                <span className="general-settings-kicker">Done control</span>
                <span className="general-settings-note">How you mark a waiting thread as not needing a reply.</span>
              </div>
              <div className="theme-picker pref-choice-grid">
                {WAITING_DISMISS_CONTROLS.map((option) => (
                  <button
                    key={option.id}
                    className={
                      prefs.waitingDismissControl === option.id
                        ? "theme-option is-active pref-choice"
                        : "theme-option pref-choice"
                    }
                    type="button"
                    onClick={() => patchAppPrefs({ waitingDismissControl: option.id })}
                  >
                    {option.title}
                    <em>{option.detail}</em>
                  </button>
                ))}
              </div>
              {dismissedThreads.length === 0 ? (
                <EmptyState
                  compact
                  align="start"
                  icon="noReply"
                  title="Nothing marked Done"
                  detail="Waiting threads you mark Done show up here."
                />
              ) : (
                <ul className="general-list">
                  {dismissedThreads.map((item) => (
                    <GeneralListRow
                      key={item.id}
                      list="waiting-done"
                      id={item.id}
                      selected={focused?.list === "waiting-done" && focused.id === item.id}
                      rowRefs={rowRefs}
                      onFocus={() => setFocused({ list: "waiting-done", id: item.id })}
                      actionLabel="Wait again"
                      onAction={() => clearWaitingDismiss(item.id)}
                    >
                      <span className="general-list-title">{item.title}</span>
                    </GeneralListRow>
                  ))}
                </ul>
              )}
            </>
          ) : null}
        </GeneralSection>

        <GeneralSection
          kicker="Muted senders"
          note="Mute an address or a whole domain with @company.com."
        >
          {prefs.mutedSenders.length === 0 ? (
            <EmptyState
              compact
              align="start"
              icon="close"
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
          note="z8l keeps people in Inbox, newsletters in Feed, and receipts or codes in Paper Trail. Gmail tabs (legacy) keeps Primary, Social, Promotions, Updates, and Forums."
        >
          <div className="theme-picker pref-choice-grid">
            {INBOX_SORT_MODES.map((option) => (
              <button
                key={option.id}
                className={
                  prefs.inboxSortMode === option.id ? "theme-option is-active pref-choice" : "theme-option pref-choice"
                }
                type="button"
                onClick={() => applyInboxSort(option.id, state.nav)}
              >
                {option.title}
                <em>{option.detail}</em>
              </button>
            ))}
          </div>
        </GeneralSection>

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
              compact
              align="start"
              icon="imbox"
              title="No teammates yet"
              detail="Add an email below. Work-domain people can be added in bulk."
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
      </div>
      <footer className="shortcut-hints">
        <span>
          click or
          <ShortcutKeys binding={ENTER_BINDING} />
          to activate
        </span>
        <span>
          <ShortcutKeys binding={ESCAPE_BINDING} />
          cancel
        </span>
        <span>
          <ShortcutKeys binding={BACKSPACE_BINDING} />
          remove
        </span>
        <span>
          <ShortcutKeys binding={UP_BINDING} />
          <ShortcutKeys binding={DOWN_BINDING} />
          move
        </span>
        <span>
          <ShortcutKeys binding={TAB_BINDING} />
          cycle
        </span>
      </footer>
    </div>
  );
}

function GeneralSection({
  kicker,
  note,
  extra,
  children,
}: {
  kicker: string;
  note?: string;
  extra?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="general-settings-well">
      <section className="general-settings-section">
        <div className={extra ? "general-settings-section-head is-split" : "general-settings-section-head"}>
          <div>
            <span className="general-settings-kicker">{kicker}</span>
            {note ? <span className="general-settings-note">{note}</span> : null}
          </div>
          {extra}
        </div>
        {children}
      </section>
    </div>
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

function PrefSwitch({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      className={on ? "pref-switch is-on" : "pref-switch"}
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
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
