import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { accountPerson } from "../format";
import { useAppPrefs } from "../appPrefs";
import { Icon } from "../icons";
import { formatShortcutLabel, getBinding } from "../shortcuts";
import { FOLDERS, TABS, actions, scheduledCount, unreadCount, type AppState } from "../store";
import { snoozedCount } from "../snooze";
import { resolveNav, Z8L_BUCKETS } from "../inboxSort";
import { Avatar } from "./Avatar";
import { LabelTagIcon } from "./LabelTag";
import { PanelResizeHandle } from "./PanelResizeHandle";
import {
  Sidebar as SidebarRoot,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "./ui/sidebar";

export function Sidebar({ state }: { state: AppState }) {
  const account = state.account;
  const { open, isMobile } = useSidebar();
  const prefs = useAppPrefs();
  const folders = prefs.legacySentMailbox ? [{ id: "sent" as const, label: "Sent" }, ...FOLDERS] : FOLDERS;
  const resolved = resolveNav(state.nav, prefs.inboxSortMode);
  const z8lMode = prefs.inboxSortMode === "z8l";
  const headerName = account?.displayName ?? (state.google?.displayName || "z8l");
  const headerEmail =
    state.syncLabel ||
    account?.email ||
    (state.uiPreview ? "UI preview" : state.dataMode === "real" ? "Connect Google in Accounts" : "Sample mailbox");
  const accountsShortcut = formatShortcutLabel(getBinding("openSettings"));
  const [peeking, setPeeking] = useState(false);
  const [hoverHost, setHoverHost] = useState<Element | null>(null);
  const peekingRef = useRef(false);
  const peekLeave = useRef(0);
  const peekExit = useRef(0);
  const sidebarWidth = prefs.sidebarWidth;

  const peekWrap = () => document.querySelector("[data-slot='sidebar-wrapper']");

  const startPeek = () => {
    window.clearTimeout(peekLeave.current);
    window.clearTimeout(peekExit.current);
    peekLeave.current = 0;
    peekExit.current = 0;
    const wrap = peekWrap();
    wrap?.classList.remove("is-sidebar-peek-leaving");
    if (peekingRef.current) {
      wrap?.classList.add("is-sidebar-peek");
      return;
    }
    peekingRef.current = true;
    wrap?.classList.add("is-sidebar-peek");
    setPeeking(true);
  };

  const endPeek = () => {
    if (peekLeave.current || peekExit.current) return;
    peekLeave.current = window.setTimeout(() => {
      peekLeave.current = 0;
      peekingRef.current = false;
      setPeeking(false);
      const wrap = peekWrap();
      wrap?.classList.add("is-sidebar-peek-leaving");
      wrap?.classList.remove("is-sidebar-peek");
      peekExit.current = window.setTimeout(() => {
        peekExit.current = 0;
        wrap?.classList.remove("is-sidebar-peek-leaving");
      }, 160);
    }, 40);
  };

  useEffect(() => {
    setHoverHost(document.querySelector("[data-slot='sidebar-wrapper']"));
    return () => {
      window.clearTimeout(peekLeave.current);
      window.clearTimeout(peekExit.current);
    };
  }, []);

  useEffect(() => {
    if (open) {
      peekingRef.current = false;
      window.clearTimeout(peekLeave.current);
      window.clearTimeout(peekExit.current);
      peekLeave.current = 0;
      peekExit.current = 0;
      const wrap = peekWrap();
      wrap?.classList.remove("is-sidebar-peek", "is-sidebar-peek-leaving");
      setPeeking(false);
    }
  }, [open]);

  useEffect(() => {
    if (open) return;
    const onMove = (event: PointerEvent) => {
      const wrap = document.querySelector("[data-slot='sidebar-wrapper']");
      const sidebar = document.querySelector("[data-slot='sidebar-container']");
      const target = event.target as Node | null;
      const rect = wrap?.getBoundingClientRect();
      const holdWidth = sidebarWidth + 16;
      const inZone =
        !!rect &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom &&
        event.clientX <= rect.left + (peekingRef.current ? holdWidth : 28);
      if (inZone || (target && sidebar?.contains(target))) {
        startPeek();
        return;
      }
      if (peekingRef.current) endPeek();
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    return () => document.removeEventListener("pointermove", onMove);
  }, [open, sidebarWidth]);

  return (
    <>
    <SidebarRoot collapsible="offcanvas">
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
                      count={unreadCount(state, { kind: "tab", tab: tab.id })}
                      onClick={() => actions().selectNav({ kind: "tab", tab: tab.id })}
                    />
                  ))}
            </SidebarMenu>
            <NavSection label="Mailboxes" />
            <SidebarMenu>
              {folders.map((folder) => (
                <NavRow
                  key={folder.id}
                  active={state.nav.kind === "mailbox" && state.nav.mailbox === folder.id}
                  icon={folder.id}
                  label={folder.label}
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
              <NavRow
                active={state.nav.kind === "scheduled"}
                icon="schedule"
                label="Scheduled"
                count={scheduledCount(state)}
                onClick={() => actions().selectNav({ kind: "scheduled" })}
              />
            </SidebarMenu>
            {state.gmailLabels.length > 0 ? (
              <>
                <NavSection label="Labels" />
                <SidebarMenu>
                  {state.gmailLabels.map((label) => (
                    <NavRow
                      key={label.id}
                      active={state.nav.kind === "label" && state.nav.id === label.id}
                      icon="tag"
                      label={label.name}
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
        <button
          className={state.settingsOpen ? "sidebar-account-header sidebar-account-btn is-on" : "sidebar-account-header sidebar-account-btn"}
          type="button"
          onClick={() => actions().openSettings("accounts")}
          aria-label="Accounts"
          title={accountsShortcut ? `Accounts (${accountsShortcut})` : "Accounts"}
        >
          {account ? (
            <Avatar person={accountPerson(account)} size={28} />
          ) : (
            <span className="sidebar-account-fallback" aria-hidden>
              z
            </span>
          )}
          <div className="sidebar-account min-w-0 flex-1">
            <div className="sidebar-name">{headerName}</div>
            <div className="sidebar-email">{headerEmail}</div>
          </div>
          <span className="sidebar-account-caret" aria-hidden>
            <Icon name="chevronRight" size={14} />
          </span>
        </button>
      </SidebarFooter>
      {isMobile || !open ? null : <PanelResizeHandle panel="sidebar" edge="end" />}
    </SidebarRoot>
    {isMobile || open || !hoverHost
      ? null
      : createPortal(
          <div
            className={peeking ? "sidebar-hover-edge is-holding" : "sidebar-hover-edge"}
            onPointerEnter={startPeek}
            aria-hidden
          />,
          hoverHost,
        )}
    </>
  );
}

function NavSection({ label }: { label: string }) {
  return (
    <div className="sidebar-nav-section" role="presentation">
      {label}
    </div>
  );
}

function NavRow({
  active,
  icon,
  label,
  count,
  countKind = "number",
  onClick,
  mark,
}: {
  active: boolean;
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  count: number;
  countKind?: "number" | "quiet";
  onClick: () => void;
  mark?: ReactNode;
}) {
  return (
    <SidebarMenuItem className="sidebar-nav-item">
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
    </SidebarMenuItem>
  );
}
