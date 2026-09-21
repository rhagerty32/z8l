import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { accountPerson } from "../format";
import { useAppPrefs } from "../appPrefs";
import { Icon } from "../icons";
import { stepPersonItem } from "../personPopoverNav";
import { formatShortcutLabel, getBinding, isTypingTarget, type ShortcutBinding } from "../shortcuts";
import { FOLDERS, TABS, actions, scheduledCount, unreadCount, type AppState } from "../store";
import { snoozedCount } from "../snooze";
import { resolveNav, Z8L_BUCKETS } from "../inboxSort";
import { Avatar } from "./Avatar";
import { LabelTagIcon } from "./LabelTag";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { ShortcutKeys } from "./ShortcutHint";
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

const ESCAPE_BINDING: ShortcutBinding = { key: "escape" };
const ENTER_BINDING: ShortcutBinding = { key: "enter" };
const UP_BINDING: ShortcutBinding = { key: "arrowup" };
const DOWN_BINDING: ShortcutBinding = { key: "arrowdown" };
const TAB_BINDING: ShortcutBinding = { key: "tab" };

function visibleItems(root: HTMLElement | null, selector: string): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((el) => el.offsetParent !== null);
}

function navRows(root: HTMLElement | null): HTMLElement[] {
  return visibleItems(root, "[data-sidebar-nav-item]");
}

function groupStops(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  const stops: HTMLElement[] = [];
  for (const group of root.querySelectorAll<HTMLElement>("[data-sidebar-nav-group]")) {
    const first = Array.from(group.querySelectorAll<HTMLElement>("[data-sidebar-nav-item]")).find(
      (el) => el.offsetParent !== null,
    );
    if (first) stops.push(first);
  }
  const account = root.querySelector<HTMLElement>("[data-sidebar-account]");
  if (account && account.offsetParent !== null) stops.push(account);
  return stops;
}

function restoreMailFocus(restore: HTMLElement | null) {
  const fallback =
    document.querySelector<HTMLElement>(".list-pane .conv-row.is-selected, .list-pane .pin-cell.is-selected") ??
    document.querySelector<HTMLElement>(".list-pane") ??
    document.querySelector<HTMLElement>(".thread-pane:not(.is-inactive)") ??
    document.querySelector<HTMLElement>(".thread-workspace") ??
    document.querySelector<HTMLElement>(".composer-editor");
  const target = restore && document.contains(restore) ? restore : fallback;
  if (!target) return;
  if (target.tabIndex < 0 && !target.hasAttribute("tabindex")) {
    target.tabIndex = -1;
  }
  target.focus({ preventScroll: true });
}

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
  const accountsBinding = getBinding("openSettings");
  const accountsShortcut = formatShortcutLabel(accountsBinding);
  const [peeking, setPeeking] = useState(false);
  const [hoverHost, setHoverHost] = useState<Element | null>(null);
  const peekingRef = useRef(false);
  const focusedRef = useRef(false);
  const peekLockedRef = useRef(false);
  const restoreRef = useRef<HTMLElement | null>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const peekLeave = useRef(0);
  const peekExit = useRef(0);
  const sidebarWidth = prefs.sidebarWidth;
  const interactive = open || peeking;

  const peekWrap = () => document.querySelector("[data-slot='sidebar-wrapper']");

  const startPeek = () => {
    if (peekLockedRef.current && !focusedRef.current) return;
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

  const finishPeek = () => {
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
  };

  const endPeek = (immediate = false) => {
    if (immediate) {
      window.clearTimeout(peekLeave.current);
      window.clearTimeout(peekExit.current);
      peekLeave.current = 0;
      peekExit.current = 0;
      finishPeek();
      return;
    }
    if (peekLeave.current || peekExit.current) return;
    peekLeave.current = window.setTimeout(() => {
      peekLeave.current = 0;
      if (focusedRef.current) return;
      finishPeek();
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
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (isTypingTarget(event.target)) return;
      const wraps = document.querySelectorAll("[data-slot='sidebar-wrapper']");
      let peekOpen = peekingRef.current;
      wraps.forEach((wrap) => {
        if (wrap.classList.contains("is-sidebar-peek") || wrap.classList.contains("is-sidebar-peek-leaving")) {
          peekOpen = true;
        }
      });
      const inSidebar = Boolean(navRef.current?.contains(event.target as Node));
      if (!inSidebar && !peekOpen) return;
      event.preventDefault();
      event.stopPropagation();
      focusedRef.current = false;
      if (peekOpen) peekLockedRef.current = true;
      peekingRef.current = false;
      setPeeking(false);
      wraps.forEach((wrap) => {
        wrap.classList.remove("is-sidebar-peek");
        if (peekOpen) wrap.classList.add("is-sidebar-peek-leaving");
      });
      window.clearTimeout(peekLeave.current);
      window.clearTimeout(peekExit.current);
      peekLeave.current = 0;
      if (peekOpen) {
        peekExit.current = window.setTimeout(() => {
          peekExit.current = 0;
          wraps.forEach((wrap) => wrap.classList.remove("is-sidebar-peek-leaving"));
        }, 160);
      }
      if (inSidebar) restoreMailFocus(restoreRef.current);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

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
      if (inZone || (target && sidebar?.contains(target)) || focusedRef.current) {
        if (peekLockedRef.current && !focusedRef.current) return;
        startPeek();
        return;
      }
      peekLockedRef.current = false;
      if (peekingRef.current) endPeek();
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    return () => document.removeEventListener("pointermove", onMove);
  }, [open, sidebarWidth]);

  const activate = (item: HTMLElement | null) => {
    if (!item) return;
    item.focus({ preventScroll: true });
  };

  const onNavKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const root = navRef.current;
    if (!root?.contains(event.target as Node)) return;
    if (!interactive && event.key !== "Escape") return;

    const rows = navRows(root);
    const stops = groupStops(root);
    const target = event.target instanceof HTMLElement ? event.target : null;
    const currentRow = target?.closest<HTMLElement>("[data-sidebar-nav-item]") ?? null;
    const currentAccount = target?.closest<HTMLElement>("[data-sidebar-account]") ?? null;
    const current = currentRow ?? currentAccount;

    if (event.key === "Tab" && stops.length) {
      event.preventDefault();
      event.stopPropagation();
      let idx = current ? stops.indexOf(current) : -1;
      if (idx < 0 && currentRow) {
        const group = currentRow.closest("[data-sidebar-nav-group]");
        const groupFirst = group ? stops.find((stop) => group.contains(stop)) : null;
        idx = groupFirst ? stops.indexOf(groupFirst) : -1;
      }
      activate(stops[stepPersonItem(stops.length, idx, "Tab", event.shiftKey)] ?? null);
      return;
    }

    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      if (!rows.length) return;
      event.preventDefault();
      event.stopPropagation();
      if (currentAccount && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        activate(event.key === "ArrowUp" ? rows[rows.length - 1] ?? null : rows[0] ?? null);
        return;
      }
      const active = currentRow ? rows.indexOf(currentRow) : -1;
      activate(rows[stepPersonItem(rows.length, active, event.key)] ?? null);
      return;
    }

    if ((event.key === "Enter" || event.key === " ") && current && (rows.includes(current) || current === currentAccount)) {
      event.preventDefault();
      event.stopPropagation();
      current.click();
    }
  };

  const onNavFocus = (event: React.FocusEvent<HTMLDivElement>) => {
    const root = navRef.current;
    if (!root) return;
    const prev = event.relatedTarget;
    if (prev instanceof HTMLElement && !root.contains(prev)) {
      restoreRef.current = prev;
    }
    focusedRef.current = true;
    if (!open) startPeek();
  };

  const onNavBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof HTMLElement && navRef.current?.contains(next)) return;
    focusedRef.current = false;
    if (!open) endPeek();
  };

  return (
    <>
    <SidebarRoot collapsible="offcanvas">
      <div
        ref={navRef}
        className="sidebar-nav-shell"
        onKeyDown={onNavKeyDown}
        onFocus={onNavFocus}
        onBlur={onNavBlur}
      >
        <SidebarContent>
          <SidebarGroup className="sidebar-nav-group">
            <SidebarGroupContent className="sidebar-nav-groups">
              <section className="sidebar-nav-well" data-sidebar-nav-group="views">
                <div className="sidebar-nav-kicker">Go to</div>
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
                          interactive={interactive}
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
                          interactive={interactive}
                          onClick={() => actions().selectNav({ kind: "tab", tab: tab.id })}
                        />
                      ))}
                </SidebarMenu>
              </section>
              <section className="sidebar-nav-well" data-sidebar-nav-group="mailboxes">
                <div className="sidebar-nav-kicker">Mailboxes</div>
                <SidebarMenu>
                  {folders.map((folder) => (
                    <NavRow
                      key={folder.id}
                      active={state.nav.kind === "mailbox" && state.nav.mailbox === folder.id}
                      icon={folder.id}
                      label={folder.label}
                      count={unreadCount(state, { kind: "mailbox", mailbox: folder.id })}
                      interactive={interactive}
                      onClick={() => actions().selectNav({ kind: "mailbox", mailbox: folder.id })}
                    />
                  ))}
                  <NavRow
                    active={state.nav.kind === "snoozed"}
                    icon="snooze"
                    label="Snoozed"
                    count={snoozedCount()}
                    interactive={interactive}
                    onClick={() => actions().selectNav({ kind: "snoozed" })}
                  />
                  <NavRow
                    active={state.nav.kind === "scheduled"}
                    icon="schedule"
                    label="Scheduled"
                    count={scheduledCount(state)}
                    interactive={interactive}
                    onClick={() => actions().selectNav({ kind: "scheduled" })}
                  />
                </SidebarMenu>
              </section>
              {state.gmailLabels.length > 0 ? (
                <section className="sidebar-nav-well" data-sidebar-nav-group="labels">
                  <div className="sidebar-nav-kicker">Labels</div>
                  <SidebarMenu>
                    {state.gmailLabels.map((label) => (
                      <NavRow
                        key={label.id}
                        active={state.nav.kind === "label" && state.nav.id === label.id}
                        icon="tag"
                        label={label.name}
                        count={unreadCount(state, { kind: "label", id: label.id })}
                        interactive={interactive}
                        onClick={() => actions().selectNav({ kind: "label", id: label.id })}
                        mark={<LabelTagIcon label={label} size={14} />}
                      />
                    ))}
                  </SidebarMenu>
                </section>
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
            data-sidebar-account=""
            tabIndex={interactive ? 0 : -1}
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
            <span className="sidebar-account-keys" aria-hidden>
              <ShortcutKeys binding={accountsBinding} />
            </span>
            <span className="sidebar-account-caret" aria-hidden>
              <Icon name="chevronRight" size={14} />
            </span>
          </button>
          <footer className="sidebar-nav-hints">
            <span>
              <ShortcutKeys binding={UP_BINDING} />
              <ShortcutKeys binding={DOWN_BINDING} />
              move
            </span>
            <span>
              <ShortcutKeys binding={ENTER_BINDING} />
              open
            </span>
            <span>
              <ShortcutKeys binding={TAB_BINDING} />
              groups
            </span>
            <span>
              <ShortcutKeys binding={ESCAPE_BINDING} />
              back
            </span>
          </footer>
        </SidebarFooter>
      </div>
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

function NavRow({
  active,
  icon,
  label,
  count,
  countKind = "number",
  interactive,
  onClick,
  mark,
}: {
  active: boolean;
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  count: number;
  countKind?: "number" | "quiet";
  interactive: boolean;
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
        data-sidebar-nav-item=""
        tabIndex={interactive ? 0 : -1}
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
