import { CircleUser, Lock } from "lucide-react";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { defaultInboxNav, resolveNav } from "../inboxSort";
import { Icon } from "../icons";
import { SIDEBAR_PAGES, navAfterHiding, sidebarItemOn, sidebarItemPatch, type SidebarPage } from "../sidebarOrder";
import { actions, type AppState } from "../store";
import { GeneralSection, PrefSwitch } from "./SettingsGeneral";

/** Settings › Sidebar. One switch per page. Reuses the General list, row and switch. */
export function SettingsSidebarPages({ state }: { state: AppState }) {
  const prefs = useAppPrefs();
  const gmailTabs = prefs.inboxSortMode === "gmail";
  const customized = Object.keys(prefs.sidebarItems).length > 0 || prefs.legacySentMailbox || prefs.sidebarMailboxOrder.length > 0;
  const inboxGroup = SIDEBAR_PAGES.filter((page) => page.group === (gmailTabs ? "tabs" : "inbox"));
  const mailboxes = SIDEBAR_PAGES.filter((page) => page.group === "mailboxes");
  const other = SIDEBAR_PAGES.filter((page) => page.group === "other");

  const isOn = (page: SidebarPage) => (page.id === "box:sent" ? prefs.legacySentMailbox : sidebarItemOn(prefs.sidebarItems, page.id));
  const waitingOff = (page: SidebarPage) => page.id === "view:waiting" && !prefs.waitingEnabled;

  const toggle = (page: SidebarPage, on: boolean) => {
    if (page.lock || waitingOff(page)) return;
    patchAppPrefs(sidebarItemPatch(prefs.sidebarItems, page.id, on));
    if (!on) {
      const home = navAfterHiding(resolveNav(state.nav, prefs.inboxSortMode), page.id, defaultInboxNav(prefs.inboxSortMode));
      if (home) actions().selectNav(home);
    }
  };

  const row = (page: SidebarPage) => {
    const locked = Boolean(page.lock);
    const unavailable = waitingOff(page);
    const on = isOn(page);
    return (
      <li
        key={page.id}
        className={locked || unavailable ? "general-list-row sidebar-page-row is-locked" : "general-list-row sidebar-page-row"}
        data-sidebar-page={page.id}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("button")) return;
          toggle(page, !on);
        }}
      >
        <span className="sidebar-page-icon">
          <Icon name={page.icon} size={16} />
        </span>
        <span className="general-list-title">
          {page.label}
          {unavailable || page.detail ? <span className="sidebar-page-detail">{unavailable ? "Off in General › Waiting." : page.detail}</span> : null}
        </span>
        {locked ? (
          <span className="sidebar-page-lock" title={page.lock} role="img" aria-label={page.lock}>
            <Lock size={13} strokeWidth={1.75} aria-hidden />
          </span>
        ) : (
          <PrefSwitch label={`Show ${page.label} in sidebar`} on={on && !unavailable} disabled={unavailable} onChange={(next) => toggle(page, next)} />
        )}
      </li>
    );
  };

  return (
    <div className="settings-general settings-sidebar-pages">
      <header className="settings-header">
        <div>
          <h2>Sidebar</h2>
          <p>Choose which pages show in the sidebar. Drag rows in the sidebar to reorder them.</p>
        </div>
        {customized ? (
          <div className="settings-header-actions">
            <button
              className="text-btn"
              type="button"
              onClick={() => patchAppPrefs({ sidebarItems: {}, sidebarMailboxOrder: [], legacySentMailbox: false })}
            >
              Reset to default
            </button>
          </div>
        ) : null}
      </header>
      <div className="settings-body settings-general-body">
        <GeneralSection
          kicker={gmailTabs ? "Go to" : "Inbox"}
          note={gmailTabs ? "Inbox sort is set to Gmail tabs (legacy), so the inbox is split into these five." : undefined}
        >
          <ul className="general-list">{inboxGroup.map(row)}</ul>
        </GeneralSection>
        <GeneralSection kicker="Mailboxes">
          <ul className="general-list">{mailboxes.map(row)}</ul>
        </GeneralSection>
        <GeneralSection kicker="More">
          <ul className="general-list">
            {other.map(row)}
            <li className="general-list-row sidebar-page-row is-locked" data-sidebar-page="settings">
              <span className="sidebar-page-icon">
                <CircleUser size={16} strokeWidth={1.75} aria-hidden />
              </span>
              <span className="general-list-title">
                Settings
                <span className="sidebar-page-detail">Always on. Opens from your name at the bottom.</span>
              </span>
              <span className="sidebar-page-lock" title="Settings can't be hidden." role="img" aria-label="Settings can't be hidden.">
                <Lock size={13} strokeWidth={1.75} aria-hidden />
              </span>
            </li>
          </ul>
        </GeneralSection>
      </div>
    </div>
  );
}
