import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  PREVIEW_LENGTHS,
  UNREAD_ACCENTS,
  addMutedSender,
  addTeamMember,
  normalizedMuteRule,
  patchAppPrefs,
  removeMutedSender,
  removeTeamMember,
  requestDesktopNotifications,
  sendTestNotification,
  setThreadMuted,
  useAppPrefs,
  type MessagePreviewLength,
  type UnreadAccent,
} from "../appPrefs";
import { THREAD_DENSITIES, THREAD_QUOTE_STYLES, THREAD_RUN_STYLES } from "../threadDisplay";
import { getTheme, setTheme, subscribeTheme, type Theme } from "../theme";
import { desktopAPI, type AppIconStyle } from "../desktopApi";
import { conversationTitle } from "../format";
import { initialsFrom } from "../person";
import { formatShortcutLabel, getBinding } from "../shortcuts";
import { actions, type AppState } from "../store";
import { domainOf, isValidEmail, normalizeEmail, workDomains } from "../teamAlignment";
import type { Person } from "../types";
import { Avatar } from "./Avatar";
import { ThreadDisplayPreview } from "./ThreadDisplayPreview";
import lightIcon from "@app-icons/AppIconLight.png";
import darkIcon from "@app-icons/AppIconDark.png";
import clearIcon from "@app-icons/AppIconClear.png";

const APP_ICONS: { id: AppIconStyle; label: string; src: string }[] = [
  { id: "light", label: "Light", src: lightIcon },
  { id: "dark", label: "Dark", src: darkIcon },
  { id: "clear", label: "Clear", src: clearIcon },
];

const THEME_OPTIONS: { id: Theme; label: string; icon: typeof Sun }[] = [
  { id: "system", label: "System", icon: Monitor },
  { id: "light", label: "Light", icon: Sun },
  { id: "dark", label: "Dark", icon: Moon },
];

export function SettingsGeneral({ state }: { state: AppState }) {
  const prefs = useAppPrefs();
  const theme = useSyncExternalStore(subscribeTheme, getTheme, getTheme);
  const [muteDraft, setMuteDraft] = useState("");
  const [teamDraft, setTeamDraft] = useState("");
  const [teamStatus, setTeamStatus] = useState("");
  const [notifyPermission, setNotifyPermission] = useState<NotificationPermission>(
    typeof Notification === "undefined" ? "denied" : Notification.permission,
  );

  useEffect(() => {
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

  return (
    <>
      <header className="settings-header">
        <div>
          <h2>General</h2>
          <p>Notifications, thread layout, unread styling, and who counts as your team.</p>
        </div>
      </header>
      <div className="settings-body">
        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Appearance</strong>
            <span>Match your system or pick a fixed theme. Window traffic lights live under Theme.</span>
          </div>
          <div className="theme-picker">
            {THEME_OPTIONS.map((option) => {
              const Icon = option.icon;
              const active = theme === option.id;
              return (
                <button
                  key={option.id}
                  className={active ? "theme-option is-active" : "theme-option"}
                  type="button"
                  onClick={() => setTheme(option.id)}
                >
                  <Icon size={16} strokeWidth={1.75} aria-hidden />
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Notifications</strong>
            <span>Your own sends are skipped. Use Send test notification to verify banners.</span>
          </div>
          <ToggleRow
            label="Desktop notifications"
            on={prefs.desktopNotificationsEnabled}
            onChange={async (on) => {
              patchAppPrefs({ desktopNotificationsEnabled: on });
              if (on) {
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
          {prefs.desktopNotificationsEnabled ? (
            <button
              className="ghost-chip pref-action"
              type="button"
              onClick={() => void sendTestNotification().then(setNotifyPermission)}
            >
              Send test notification
            </button>
          ) : null}
          {prefs.desktopNotificationsEnabled && notifyPermission === "denied" ? (
            <p className="pref-note">Notifications are blocked in the browser or system settings.</p>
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
              className="ghost-chip"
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
            <strong>Thread list</strong>
            <span>Unread threads can use a dot, a light background, bold text, or any mix. The accent colors the dot and the background.</span>
          </div>
          <ToggleRow
            label="Unread dot"
            on={prefs.unreadShowDot}
            onChange={(on) => patchAppPrefs({ unreadShowDot: on })}
          />
          <ToggleRow
            label="Unread background"
            on={prefs.unreadShowBackground}
            onChange={(on) => patchAppPrefs({ unreadShowBackground: on })}
          />
          <ToggleRow
            label="Bold unread text"
            on={prefs.unreadBold}
            onChange={(on) => patchAppPrefs({ unreadBold: on })}
          />
          <div className="pref-accent-row">
            <span>Accent</span>
            <div className="pref-accents">
              {UNREAD_ACCENTS.map((accent) => (
                <button
                  key={accent.id}
                  className={prefs.unreadAccent === accent.id ? "pref-accent is-active" : "pref-accent"}
                  type="button"
                  title={accent.title}
                  aria-label={accent.title}
                  style={{ background: `#${accent.hex}` }}
                  onClick={() => patchAppPrefs({ unreadAccent: accent.id as UnreadAccent })}
                />
              ))}
            </div>
          </div>
          <UnreadPreview prefs={prefs} />
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Mailboxes</strong>
            <span>Sent mail stays in the inbox by default, like a chat. Turn this on for a separate Sent folder.</span>
          </div>
          <ToggleRow
            label="Sent mailbox (legacy)"
            on={prefs.legacySentMailbox}
            onChange={(on) => {
              patchAppPrefs({ legacySentMailbox: on });
              if (!on && state.nav.kind === "mailbox" && state.nav.mailbox === "sent") {
                actions().selectNav({ kind: "tab", tab: "primary" });
              }
            }}
          />
        </div>

        <div className="settings-thread-studio">
          <div className="settings-thread-controls">
        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Thread layout</strong>
            <span>How consecutive messages from the same person sit in the chat.</span>
          </div>
          <div className="theme-picker">
            {THREAD_RUN_STYLES.map((option) => (
              <button
                key={option.id}
                className={prefs.threadRunStyle === option.id ? "theme-option is-active pref-choice" : "theme-option pref-choice"}
                type="button"
                onClick={() => patchAppPrefs({ threadRunStyle: option.id })}
              >
                {option.title}
                <em>{option.detail}</em>
              </button>
            ))}
          </div>
          {prefs.threadRunStyle !== "digest" ? (
            <ToggleRow
              label="Auto-collapse long same-sender runs"
              on={prefs.threadAutoDigest}
              onChange={(on) => patchAppPrefs({ threadAutoDigest: on })}
            />
          ) : null}
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Quotes and signatures</strong>
            <span>Quoted history and detected signatures stay collapsed until you open them. Find in thread still expands a hit.</span>
          </div>
          <div className="theme-picker">
            {THREAD_QUOTE_STYLES.map((option) => (
              <button
                key={option.id}
                className={prefs.threadQuoteStyle === option.id ? "theme-option is-active pref-choice" : "theme-option pref-choice"}
                type="button"
                onClick={() => patchAppPrefs({ threadQuoteStyle: option.id })}
              >
                {option.title}
                <em>{option.detail}</em>
              </button>
            ))}
          </div>
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Thread density</strong>
            <span>Padding between bubbles. Compact is the default for mail bursts.</span>
          </div>
          <div className="theme-picker">
            {THREAD_DENSITIES.map((option) => (
              <button
                key={option.id}
                className={prefs.threadDensity === option.id ? "theme-option is-active" : "theme-option"}
                type="button"
                onClick={() => patchAppPrefs({ threadDensity: option.id })}
              >
                {option.title}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Messages</strong>
            <span>Long messages collapse in the thread. Click a collapsed message to open the full thing.</span>
          </div>
          <div className="theme-picker">
            {PREVIEW_LENGTHS.map((option) => (
              <button
                key={option.id}
                className={prefs.messagePreviewLength === option.id ? "theme-option is-active" : "theme-option"}
                type="button"
                onClick={() => patchAppPrefs({ messagePreviewLength: option.id as MessagePreviewLength })}
              >
                {option.title}
              </button>
            ))}
          </div>
        </div>
          </div>
          <ThreadDisplayPreview />
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Panels</strong>
            <span>
              These are the defaults when z8l opens. You can still hide a panel from the toolbar. Inspector shortcut{" "}
              {formatShortcutLabel(getBinding("toggleInspector"))}.
            </span>
          </div>
          <ToggleRow
            label="Sidebar"
            on={prefs.sidebarOpen}
            onChange={(on) => patchAppPrefs({ sidebarOpen: on })}
          />
          <ToggleRow
            label="Conversation list"
            on={prefs.conversationListOpen}
            onChange={(on) => patchAppPrefs({ conversationListOpen: on })}
          />
          <ToggleRow
            label="Inspector"
            on={prefs.inspectorOpen}
            onChange={(on) => patchAppPrefs({ inspectorOpen: on })}
          />
        </div>

        <AppIconPicker />

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Account</strong>
            <span>Google sign-in is in Accounts. This is the mailbox currently in the sidebar.</span>
          </div>
          {state.account ? (
            <ul className="pref-people">
              <li>
                <Avatar person={personFor(state, state.account.email)} size={28} />
                <div>
                  <strong>{state.account.displayName}</strong>
                  <span>{state.account.email}</span>
                </div>
                <button
                  className="text-btn"
                  type="button"
                  onClick={() => actions().openSettings("accounts")}
                >
                  Manage
                </button>
              </li>
            </ul>
          ) : (
            <p className="pref-empty">No account signed in.</p>
          )}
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
              className="ghost-chip"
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

function AppIconPicker() {
  const [appIcon, setAppIcon] = useState<AppIconStyle>("light");
  const api = desktopAPI();

  useEffect(() => {
    void api?.appIcon?.().then((style) => {
      if (style) setAppIcon(style);
    });
  }, [api]);

  return (
    <div className="settings-field">
      <div className="settings-field-label">
        <strong>App icon</strong>
        <span>
          Light, Dark, and Clear are rendered from the Icon Composer file. This only changes the Dock icon while z8l is
          running.
        </span>
      </div>
      <div className="app-icon-picker">
        {APP_ICONS.map((option) => {
          const active = appIcon === option.id;
          return (
            <button
              key={option.id}
              className={active ? "app-icon-option is-active" : "app-icon-option"}
              type="button"
              title={`Use the ${option.label.toLowerCase()} app icon in the Dock`}
              onClick={() => {
                setAppIcon(option.id);
                void api?.setAppIcon?.(option.id);
              }}
            >
              <img src={option.src} alt="" width={72} height={72} />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>
    </div>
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
      <div className="theme-picker">
        <button className={on ? "theme-option is-active" : "theme-option"} type="button" onClick={() => onChange(true)}>
          On
        </button>
        <button className={!on ? "theme-option is-active" : "theme-option"} type="button" onClick={() => onChange(false)}>
          Off
        </button>
      </div>
    </div>
  );
}

function UnreadPreview({
  prefs,
}: {
  prefs: {
    unreadShowDot: boolean;
    unreadShowBackground: boolean;
    unreadBold: boolean;
    unreadAccent: UnreadAccent;
  };
}) {
  const hex = UNREAD_ACCENTS.find((item) => item.id === prefs.unreadAccent)?.hex ?? "5B9CFF";
  return (
    <div
      className="unread-preview"
      style={{
        background: prefs.unreadShowBackground ? `#${hex}38` : "var(--hover)",
        fontWeight: prefs.unreadBold ? 620 : 400,
      }}
      aria-label="Unread thread preview"
    >
      <div className="conv-top">
        {prefs.unreadShowDot ? <span className="unread-dot" style={{ background: `#${hex}`, opacity: 1 }} /> : null}
        <span className="conv-title">Revenue share split</span>
        <span className="conv-time">12:24 PM</span>
      </div>
      <div className="conv-snippet">Ashley Foggett: Thank you for the quick response.</div>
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
