import { Settings } from "lucide-react";
import { accountPerson } from "../format";
import { Icon } from "../icons";
import { useShortcutBindings, type ShortcutId } from "../shortcuts";
import { FOLDERS, TABS, actions, unreadCount, type AppState } from "../store";
import type { InboxTab } from "../types";
import { Avatar } from "./Avatar";
import { ShortcutHint } from "./ShortcutHint";
import { TrafficLights } from "./TrafficLights";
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
  SidebarTrigger,
  useSidebar,
} from "./ui/sidebar";

const TAB_SHORTCUT: Record<InboxTab, ShortcutId> = {
  primary: "navPrimary",
  social: "navSocial",
  promotions: "navPromotions",
  updates: "navUpdates",
  forums: "navForums",
};

const FOLDER_SHORTCUT: Record<(typeof FOLDERS)[number]["id"], ShortcutId> = {
  drafts: "navDrafts",
  spam: "navSpam",
  trash: "navTrash",
};

export function Sidebar({ state }: { state: AppState }) {
  const account = state.account;
  const bindings = useShortcutBindings();
  const { state: sidebarState } = useSidebar();
  const headerName = account?.displayName ?? (state.google?.displayName || "z8l");
  const headerEmail =
    state.syncLabel ||
    account?.email ||
    (state.dataMode === "real" ? "Connect Google in Accounts" : "Sample mailbox");

  return (
    <SidebarRoot collapsible="icon">
      <SidebarHeader className="sidebar-account-header-wrap">
        <TrafficLights compact={sidebarState === "collapsed"} />
        <div className="sidebar-account-header">
          {account ? (
            <ShortcutHint label={account.displayName} placement="right">
              <Avatar person={accountPerson(account)} size={28} />
            </ShortcutHint>
          ) : (
            <span className="sidebar-account-fallback" aria-hidden>
              z
            </span>
          )}
          <div className="sidebar-account min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <div className="sidebar-name">{headerName}</div>
            <div className="sidebar-email">{headerEmail}</div>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup className="sidebar-nav-group">
          <SidebarGroupContent>
            <SidebarMenu>
              <NavRow
                active={state.nav.kind === "unread"}
                icon="unread"
                label="Unread"
                shortcutId="navUnread"
                count={unreadCount(state, { kind: "unread" })}
                onClick={() => actions().selectNav({ kind: "unread" })}
              />
              {TABS.map((tab) => (
                <NavRow
                  key={tab.id}
                  active={state.nav.kind === "tab" && state.nav.tab === tab.id}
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
              {FOLDERS.map((folder) => (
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
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="sidebar-dock-wrap">
        <div className="sidebar-dock">
          <div className="sidebar-dock-leading">
            <ShortcutHint label="Settings" binding={bindings.openSettings} placement="right">
              <button
                className={state.settingsOpen ? "icon-btn is-on" : "icon-btn"}
                type="button"
                onClick={() =>
                  actions().openSettings(state.dataMode === "real" && !state.google ? "accounts" : "theme")
                }
                aria-label="Settings"
              >
                <Settings size={16} strokeWidth={1.75} aria-hidden />
              </button>
            </ShortcutHint>
          </div>
          <ShortcutHint
            label={sidebarState === "collapsed" ? "Open sidebar" : "Close sidebar"}
            binding={bindings.toggleSidebar}
            placement="right"
          >
            <SidebarTrigger className="icon-btn" />
          </ShortcutHint>
        </div>
      </SidebarFooter>
      <SidebarRail />
    </SidebarRoot>
  );
}

function NavRow({
  active,
  icon,
  label,
  shortcutId,
  count,
  onClick,
}: {
  active: boolean;
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  shortcutId: ShortcutId;
  count: number;
  onClick: () => void;
}) {
  const bindings = useShortcutBindings();
  return (
    <SidebarMenuItem className="sidebar-nav-item">
      <ShortcutHint label={label} binding={bindings[shortcutId]} placement="right">
        <SidebarMenuButton
          className="sidebar-nav-btn grid grid-cols-[1rem_minmax(0,1fr)_3ch] gap-x-2 overflow-visible px-2 py-0"
          isActive={active}
          onClick={onClick}
          type="button"
        >
          <Icon name={icon} />
          <span className="sidebar-nav-label">{label}</span>
          <span className="sidebar-nav-count">{count > 0 ? count : ""}</span>
        </SidebarMenuButton>
      </ShortcutHint>
    </SidebarMenuItem>
  );
}
