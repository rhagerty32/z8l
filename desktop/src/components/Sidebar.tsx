import type { ReactNode } from "react";
import { accountPerson } from "../format";
import { useAppPrefs } from "../appPrefs";
import { Icon } from "../icons";
import { useShortcutBindings, type ShortcutBinding, type ShortcutId } from "../shortcuts";
import { FOLDERS, TABS, actions, unreadCount, waitingCount, type AppState } from "../store";
import { snoozedCount } from "../snooze";
import { resolveNav, Z8L_BUCKETS } from "../inboxSort";
import type { InboxTab, Z8lBucket } from "../types";
import { Avatar } from "./Avatar";
import { LabelTagIcon } from "./LabelTag";
import { ShortcutHint } from "./ShortcutHint";
import { TrafficLights } from "./TrafficLights";
import { PanelResizeHandle } from "./PanelResizeHandle";
import {
  Sidebar as SidebarRoot,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from "./ui/sidebar";

const TAB_SHORTCUT: Record<InboxTab, ShortcutId> = {
  primary: "navPrimary",
  social: "navSocial",
  promotions: "navPromotions",
  updates: "navUpdates",
  forums: "navForums",
};

const Z8L_SHORTCUT: Record<Z8lBucket, ShortcutId> = {
  imbox: "navPrimary",
  feed: "navSocial",
  paperTrail: "navUpdates",
};

const FOLDER_SHORTCUT: Partial<Record<(typeof FOLDERS)[number]["id"] | "sent", ShortcutId>> = {
  sent: "goSent",
  drafts: "navDrafts",
  archive: "navArchive",
  spam: "navSpam",
  trash: "navTrash",
};

export function Sidebar({ state }: { state: AppState }) {
  const account = state.account;
  const { state: sidebarState, isMobile } = useSidebar();
  const prefs = useAppPrefs();
  const bindings = useShortcutBindings();
  const folders = prefs.legacySentMailbox ? [{ id: "sent" as const, label: "Sent" }, ...FOLDERS] : FOLDERS;
  const resolved = resolveNav(state.nav, prefs.inboxSortMode);
  const z8lMode = prefs.inboxSortMode === "z8l";
  const headerName = account?.displayName ?? (state.google?.displayName || "z8l");
  const headerEmail =
    state.syncLabel ||
    account?.email ||
    (state.dataMode === "real" ? "Connect Google in Accounts" : "Sample mailbox");

  return (
    <SidebarRoot collapsible="icon">
      <SidebarHeader className="sidebar-chrome-header">
        <TrafficLights compact={sidebarState === "collapsed"} />
        <InboxPulse state={state} collapsed={sidebarState === "collapsed"} />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup className="sidebar-nav-group">
          <SidebarGroupContent>
            <SidebarMenu>
              {z8lMode
                ? Z8L_BUCKETS.map((bucket) => (
                    <NavRow
                      key={bucket.id}
                      active={resolved.kind === "z8l" && resolved.bucket === bucket.id}
                      icon={bucket.id}
                      label={bucket.label}
                      shortcutId={Z8L_SHORTCUT[bucket.id]}
                      count={unreadCount(state, { kind: "z8l", bucket: bucket.id })}
                      countKind={bucket.id === "imbox" ? "number" : "quiet"}
                      onClick={() => actions().selectNav({ kind: "z8l", bucket: bucket.id })}
                    />
                  ))
                : TABS.map((tab) => (
                    <NavRow
                      key={tab.id}
                      active={resolved.kind === "tab" && resolved.tab === tab.id}
                      icon={tab.id}
                      label={tab.label}
                      shortcutId={TAB_SHORTCUT[tab.id]}
                      count={unreadCount(state, { kind: "tab", tab: tab.id })}
                      onClick={() => actions().selectNav({ kind: "tab", tab: tab.id })}
                    />
                  ))}
            </SidebarMenu>
            <SidebarSeparator className="sidebar-nav-separator" />
            <SidebarMenu>
              {folders.map((folder) => (
                <NavRow
                  key={folder.id}
                  active={state.nav.kind === "mailbox" && state.nav.mailbox === folder.id}
                  icon={folder.id}
                  label={folder.label}
                  shortcutId={FOLDER_SHORTCUT[folder.id]}
                  count={unreadCount(state, { kind: "mailbox", mailbox: folder.id })}
                  onClick={() => actions().selectNav({ kind: "mailbox", mailbox: folder.id })}
                />
              ))}
              <NavRow
                active={state.nav.kind === "snoozed"}
                icon="snooze"
                label="Snoozed"
                count={snoozedCount()}
                onClick={() => actions().selectNav({ kind: "snoozed" })}
              />
            </SidebarMenu>
            {state.gmailLabels.length > 0 ? (
              <>
                <SidebarSeparator className="sidebar-nav-separator" />
                <SidebarMenu>
                  {state.gmailLabels.map((label) => (
                    <NavRow
                      key={label.id}
                      active={state.nav.kind === "label" && state.nav.id === label.id}
                      icon="tag"
                      label={label.name}
                      binding={state.labelHotkeys[label.id]}
                      count={unreadCount(state, { kind: "label", id: label.id })}
                      onClick={() => actions().selectNav({ kind: "label", id: label.id })}
                      mark={<LabelTagIcon label={label} size={14} />}
                    />
                  ))}
                </SidebarMenu>
              </>
            ) : null}
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="sidebar-dock-wrap">
        <ShortcutHint label="Settings" binding={bindings.openSettings} placement="right">
          <button
            className={state.settingsOpen ? "sidebar-account-header sidebar-account-btn is-on" : "sidebar-account-header sidebar-account-btn"}
            type="button"
            onClick={() => actions().openSettings("accounts")}
            aria-label="Settings"
          >
            {account ? (
              <Avatar person={accountPerson(account)} size={28} />
            ) : (
              <span className="sidebar-account-fallback" aria-hidden>
                z
              </span>
            )}
            <div className="sidebar-account min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
              <div className="sidebar-name">{headerName}</div>
              <div className="sidebar-email">{headerEmail}</div>
            </div>
          </button>
        </ShortcutHint>
      </SidebarFooter>
      {isMobile ? null : sidebarState === "collapsed" ? (
        <SidebarRail />
      ) : (
        <PanelResizeHandle panel="sidebar" edge="end" />
      )}
    </SidebarRoot>
  );
}

function InboxPulse({ state, collapsed }: { state: AppState; collapsed: boolean }) {
  const bindings = useShortcutBindings();
  const prefs = useAppPrefs();
  const unread = unreadCount(state, { kind: "unread" });
  const waiting = waitingCount(state);
  const showWaiting = prefs.waitingEnabled;
  const caughtUp = unread === 0 && (!showWaiting || waiting === 0);
  const unreadOn = state.nav.kind === "unread";
  const waitingOn = state.nav.kind === "waiting";

  if (caughtUp && !collapsed) {
    return (
      <div className="sidebar-pulse" role="status">
        <span className="sidebar-pulse-caught">All caught up</span>
      </div>
    );
  }

  return (
    <div className="sidebar-pulse" role="group" aria-label="Inbox pulse">
      <ShortcutHint label="Unread" binding={bindings.navUnread} placement="right">
        <button
          className={unreadOn ? "sidebar-pulse-part is-on" : "sidebar-pulse-part"}
          type="button"
          aria-pressed={unreadOn}
          aria-label={`${unread} unread`}
          title="Unread"
          onClick={() => actions().selectNav({ kind: "unread" })}
        >
          <span className="sidebar-pulse-num">{unread}</span>
          <span className="sidebar-pulse-word"> unread</span>
        </button>
      </ShortcutHint>
      {showWaiting ? (
        <>
          <span className="sidebar-pulse-sep" aria-hidden>
            ·
          </span>
          <ShortcutHint label="Waiting" binding={bindings.navWaiting} placement="right">
            <button
              className={waitingOn ? "sidebar-pulse-part is-on" : "sidebar-pulse-part"}
              type="button"
              aria-pressed={waitingOn}
              aria-label={`${waiting} waiting`}
              title="Waiting on a reply"
              onClick={() => actions().selectNav({ kind: "waiting" })}
            >
              <span className="sidebar-pulse-num">{waiting}</span>
              <span className="sidebar-pulse-word"> waiting</span>
            </button>
          </ShortcutHint>
        </>
      ) : null}
    </div>
  );
}

function NavRow({
  active,
  icon,
  label,
  shortcutId,
  binding,
  count,
  countKind = "number",
  onClick,
  mark,
}: {
  active: boolean;
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  shortcutId?: ShortcutId;
  binding?: ShortcutBinding;
  count: number;
  countKind?: "number" | "quiet";
  onClick: () => void;
  mark?: ReactNode;
}) {
  const bindings = useShortcutBindings();
  const hint = binding ?? (shortcutId ? bindings[shortcutId] : undefined);
  const button = (
    <SidebarMenuButton
      className="sidebar-nav-btn grid grid-cols-[1rem_minmax(0,1fr)_minmax(3ch,auto)] gap-x-2 overflow-visible px-2 py-0"
      isActive={active}
      onClick={onClick}
      type="button"
    >
      {mark ?? <Icon name={icon} />}
      <span className="sidebar-nav-label">{label}</span>
      <span className={countKind === "quiet" ? "sidebar-nav-count is-quiet" : "sidebar-nav-count"}>
        {count > 0 ? (countKind === "quiet" ? "new" : count) : ""}
      </span>
    </SidebarMenuButton>
  );
  return (
    <SidebarMenuItem className="sidebar-nav-item">
      {hint ? (
        <ShortcutHint label={label} binding={hint} placement="right">
          {button}
        </ShortcutHint>
      ) : (
        button
      )}
    </SidebarMenuItem>
  );
}
