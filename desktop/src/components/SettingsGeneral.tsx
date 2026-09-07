import { useEffect, useState } from "react";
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
import { actions, conversationWaitingStatus, type AppState } from "../store";
import { clearWaitingDismiss, useWaitingDismissed, waitingDismissedIDs } from "../waiting";
import type { InboxSortMode, Nav } from "../types";
import { domainOf, isValidEmail, normalizeEmail, workDomains } from "../teamAlignment";
import type { Person } from "../types";
import { Avatar } from "./Avatar";

export function SettingsGeneral({ state }: { state: AppState }) {
  const prefs = useAppPrefs();
  useWaitingDismissed();
  const [muteDraft, setMuteDraft] = useState("");
  const [teamDraft, setTeamDraft] = useState("");
  const [teamStatus, setTeamStatus] = useState("");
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

  return (
    <>
      <header className="settings-header">
        <div>
          <h2>General</h2>
          <p>Inbox sort, notifications, mutes, mailboxes, and who counts as your team.</p>
        </div>
      </header>
      <div className="settings-body settings-general-body">
        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Notifications</strong>
            <span>Your own sends are skipped. Remind me later can still banner after you quit. Send a test banner here. The first run should prompt for permission in System Settings.</span>
          </div>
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
            <p className="pref-note">
              {notifyError ?? "Notifications are blocked. Allow z8l in System Settings → Notifications, then try again."}
            </p>
          ) : null}
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Muted threads</strong>
            <span>Mute a thread from the inspector or its context menu. Muted threads stay unread but never banner.</span>
          </div>
          {mutedThreads.length === 0 ? (
            <p className="pref-empty">No muted threads.</p>
          ) : (
            <ul className="pref-list">
              {mutedThreads.map((item) => (
                <li key={item.id}>
                  <span>{item.title}</span>
                  <button className="text-btn" type="button" onClick={() => setThreadMuted(item.id, false)}>
                    Unmute
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="settings-field">
          <div className="pref-section-head">
            <div className="settings-field-label">
              <strong>Waiting</strong>
              <span>
                Threads where you sent last and a reply would still be useful. Turn this off to hide the Waiting list and
                Done.
              </span>
            </div>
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
          </div>
          {prefs.waitingEnabled ? (
            <>
              <div className="settings-field-label settings-field-label-sub">
                <strong>Done control</strong>
                <span>How you mark a waiting thread as not needing a reply.</span>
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
                <p className="pref-empty">Nothing marked Done.</p>
              ) : (
                <ul className="pref-list">
                  {dismissedThreads.map((item) => (
                    <li key={item.id}>
                      <span>{item.title}</span>
                      <button className="text-btn" type="button" onClick={() => clearWaitingDismiss(item.id)}>
                        Wait again
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : null}
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Muted senders</strong>
            <span>Mute an address or a whole domain with @company.com.</span>
          </div>
          {prefs.mutedSenders.length === 0 ? (
            <p className="pref-empty">No muted senders.</p>
          ) : (
            <ul className="pref-list">
              {prefs.mutedSenders.map((rule) => (
                <li key={rule}>
                  <span>{rule}</span>
                  <button className="text-btn" type="button" onClick={() => removeMutedSender(rule)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="pref-add-row">
            <input
              value={muteDraft}
              onChange={(e) => setMuteDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  if (addMutedSender(muteDraft)) setMuteDraft("");
                }
              }}
              placeholder="name@company.com or @company.com"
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
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Inbox sort</strong>
            <span>
              z8l keeps people in Inbox, newsletters in Feed, and receipts or codes in Paper Trail. Gmail tabs
              (legacy) keeps Primary, Social, Promotions, Updates, and Forums.
            </span>
          </div>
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
        </div>

        <div className="settings-field">
          <div className="pref-section-head">
            <div className="settings-field-label">
              <strong>Sent mailbox</strong>
              <span>Sent mail stays in the inbox by default, like a chat. Turn this on for a separate Sent folder.</span>
            </div>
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
          </div>
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Team members</strong>
            <span>
              In a thread with people outside the team, teammates sit on the right with you. If the thread is only
              your team, only you stay on the right.
            </span>
          </div>
          {teamPeople.length === 0 ? (
            <p className="pref-empty">No teammates yet.</p>
          ) : (
            <ul className="pref-people">
              {teamPeople.map((person) => (
                <li key={person.email}>
                  <Avatar person={person} size={28} />
                  <div>
                    <strong>{person.name}</strong>
                    <span>{person.email}</span>
                  </div>
                  <button className="text-btn" type="button" onClick={() => removeTeamMember(person.email)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="pref-add-row">
            <input
              value={teamDraft}
              onChange={(e) => setTeamDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const result = addTeamMember(teamDraft, selfEmails);
                  applyTeamResult(result, setTeamDraft, setTeamStatus);
                }
              }}
              placeholder="name@company.com"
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
            <p className="pref-note">
              Sign in with a work email to auto-add people on your domain. Gmail and other public inboxes are skipped.
            </p>
          )}
          {teamStatus ? <p className="pref-note">{teamStatus}</p> : null}
        </div>
      </div>
    </>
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
