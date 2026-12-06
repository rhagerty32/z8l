import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { accountChoices, type AccountChoice } from "../accountSwitcher";
import { accountAvatarPerson } from "../format";
import { useAppPrefs } from "../appPrefs";
import { Icon } from "../icons";
import { eventMatchesShortcut, getBinding, isTypingTarget } from "../shortcuts";
import { focusOpenMailboxRow } from "../listFocus";
import { sidebarKeyAction, type SidebarCommand, type SidebarStop } from "../sidebarNav";
import { rememberSurfaceFocus } from "../surfaceFocus";
import { FOLDERS, TABS, actions, scheduledCount, unreadConversationIds, unreadCount, useAppPick, useListInputsVersion } from "../store";
import { bulkMarkRead } from "../threadBulk";
import type { InboxTab, Mailbox, Nav, Z8lBucket } from "../types";
import { snoozedCount } from "../snooze";
import { resolveNav } from "../inboxSort";
import { accountsPreview, sidebarPreview } from "../uiPreview";
import { Avatar } from "./Avatar";
import { ContextMenu, MenuDivider, MenuItem } from "./ContextMenu";
import { LabelTagIcon } from "./LabelTag";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { EmptyState, SurfaceHint } from "./EmptyState";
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

function isZ8lBucket(id: string): id is Z8lBucket {
  return id === "imbox" || id === "feed" || id === "paperTrail";
}

function isInboxTab(id: string): id is InboxTab {
  return id === "primary" || id === "social" || id === "promotions" || id === "updates" || id === "forums";
}

function isMailbox(id: string): id is Mailbox {
  return id === "sent" || id === "drafts" || id === "trash" || id === "spam" || id === "archive";
}

/** The list behind a sidebar row, so Mark all as read stays inside that row. */
function navForSidebarStop(stopId: string, z8lMode: boolean): Nav | null {
  if (stopId.startsWith("view:")) {
    const id = stopId.slice("view:".length);
    if (z8lMode && isZ8lBucket(id)) return { kind: "z8l", bucket: id };
    if (!z8lMode && isInboxTab(id)) return { kind: "tab", tab: id };
    return null;
  }
  if (stopId === "box:snoozed") return { kind: "snoozed" };
  if (stopId === "box:scheduled") return { kind: "scheduled" };
  if (stopId.startsWith("box:")) {
    const id = stopId.slice("box:".length);
    if (isMailbox(id)) return { kind: "mailbox", mailbox: id };
    return null;
  }
  if (stopId.startsWith("label:") && stopId !== "label:empty") return { kind: "label", id: stopId.slice("label:".length) };
  return null;
}

function readStops(root: HTMLElement | null): SidebarStop[] {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>("[data-sidebar-stop]")].flatMap((el) => {
    if (el.offsetParent === null) return [];
    const id = el.dataset.sidebarStop;
    if (!id) return [];
    const kind = el.dataset.sidebarKind;
    return [
      {
        id,
        kind: kind === "header" || kind === "account" ? kind : "item",
        groupId: el.dataset.sidebarGroup || null,
        label: el.dataset.sidebarLabel || "",
      } satisfies SidebarStop,
    ];
  });
}

function reservedTypeaheadKeys(): string[] {
  const go = getBinding("openGo");
  if (!go.key || go.meta || go.ctrl || go.alt || go.shift || go.key.length !== 1) return [];
  return [go.key.toLowerCase()];
}

function clearSidebarCursor(root: HTMLElement | null) {
  root?.querySelectorAll(".is-kb-focus").forEach((node) => node.classList.remove("is-kb-focus"));
}

function focusStop(root: HTMLElement, el: HTMLElement | null) {
  root.querySelectorAll(".is-kb-focus").forEach((node) => node.classList.remove("is-kb-focus"));
  if (!el) return;
  el.classList.add("is-kb-focus");
  el.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  const rect = el.getBoundingClientRect();
  if (rect.right > 0) el.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function isSidebarMenuKey(event: ReactKeyboardEvent) {
  if (event.repeat || event.nativeEvent.isComposing || event.key === "Process") return false;
  if (event.key === "ContextMenu") return true;
  return eventMatchesShortcut(event, "openContextMenu") || eventMatchesShortcut(event, "openSidebarMenu");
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

const SIDEBAR_KEYS = [
  "account",
  "google",
  "people",
  "nav",
  "syncLabel",
  "uiPreview",
  "dataMode",
  "gmailLabels",
  "settingsOpen",
  "conversations",
  "messages",
] as const;

export const Sidebar = memo(function Sidebar() {
  const state = useAppPick(SIDEBAR_KEYS);
  useListInputsVersion();
  const account = state.account;
  const { open, isMobile } = useSidebar();
  const prefs = useAppPrefs();
  const folders = prefs.legacySentMailbox ? [{ id: "sent" as const, label: "Sent" }, ...FOLDERS] : FOLDERS;
  const resolved = resolveNav(state.nav, prefs.inboxSortMode);
  const z8lMode = prefs.inboxSortMode === "z8l";
  const self = accountAvatarPerson(account, state.google, state.people);
  const headerName = account?.displayName ?? (state.google?.displayName || "z8l");
  const headerEmail =
    state.syncLabel ||
    account?.email ||
    (state.uiPreview ? "UI preview" : "Connect Google in Accounts");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [switcher, setSwitcher] = useState<{ x: number; y: number; returnTo: HTMLElement } | null>(null);
  const [sideMenu, setSideMenu] = useState<{
    x: number;
    y: number;
    returnTo: HTMLElement;
    kind: "header" | "item" | "account";
    groupId: string | null;
    nav: Nav | null;
  } | null>(null);
  const [peeking, setPeeking] = useState(false);
  const [hoverHost, setHoverHost] = useState<Element | null>(null);
  const peekingRef = useRef(false);
  const focusedRef = useRef(false);
  const peekLockedRef = useRef(false);
  const restoreRef = useRef<HTMLElement | null>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const typeBuffer = useRef("");
  const typeTimer = useRef(0);
  const [typed, setTyped] = useState("");
  const peekLeave = useRef(0);
  const peekExit = useRef(0);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = Boolean(switcher || sideMenu);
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
    }, 320);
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
      window.clearTimeout(typeTimer.current);
    };
  }, []);

  useEffect(() => {
    if (open || switcher || sideMenu) return;
    const active = document.activeElement;
    if (active instanceof Node && navRef.current?.contains(active)) return;
    focusedRef.current = false;
    if (peekingRef.current) endPeek();
  }, [open, switcher, sideMenu]);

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
      if (document.querySelector("[data-z8l-menu]")) return;
      const inSidebar = Boolean(navRef.current?.contains(event.target as Node));
      if (!inSidebar && !peekOpen) return;
      clearSidebarCursor(navRef.current);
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
        }, 320);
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
      if (menuOpenRef.current) {
        startPeek();
        return;
      }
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

  const openSwitcher = (from?: HTMLElement | null) => {
    const btn = from ?? navRef.current?.querySelector<HTMLElement>("[data-sidebar-account]");
    const root = navRef.current;
    if (!(btn instanceof HTMLElement) || !root) return;
    if (!open) startPeek();
    focusStop(root, btn);
    const place = () => {
      const rect = btn.getBoundingClientRect();
      setSideMenu(null);
      setSwitcher({ x: Math.max(12, rect.left), y: Math.round(rect.top), returnTo: btn });
    };
    if (btn.getBoundingClientRect().right <= 8) window.setTimeout(place, 180);
    else place();
  };

  const openSideMenu = (el: HTMLElement, x?: number, y?: number) => {
    const rect = el.getBoundingClientRect();
    const kind = el.dataset.sidebarKind;
    setSwitcher(null);
    const itemKind = kind === "header" || kind === "account" ? kind : "item";
    const nav = itemKind === "item" ? navForSidebarStop(el.dataset.sidebarStop ?? "", z8lMode) : null;
    if (itemKind === "item" && !nav) return;
    setSideMenu({
      x: x ?? Math.round(rect.right - 8),
      y: y ?? Math.round(rect.top + 6),
      returnTo: el,
      kind: itemKind,
      groupId: el.dataset.sidebarGroup || null,
      nav,
    });
  };

  const toggleGroup = (group: string) => {
    setCollapsed((prev) => {
      const nextCollapsed = !prev[group];
      pendingFocus.current = nextCollapsed ? `header:${group}` : `first:${group}`;
      return { ...prev, [group]: nextCollapsed };
    });
  };

  const applyCommand = (command: SidebarCommand, current: HTMLElement | null) => {
    const root = navRef.current;
    if (!root) return;
    if (command.type === "move") {
      focusStop(root, root.querySelector<HTMLElement>(`[data-sidebar-stop="${CSS.escape(command.id)}"]`));
      return;
    }
    if (command.type === "open") {
      if (!current) return;
      if (current.dataset.sidebarKind === "header" && current.dataset.sidebarGroup) {
        toggleGroup(current.dataset.sidebarGroup);
        return;
      }
      if (current.dataset.sidebarKind === "account") {
        current.click();
        return;
      }
      if (current.hasAttribute("data-sidebar-nav-item")) {
        rememberSurfaceFocus(current);
        clearSidebarCursor(root);
        typeBuffer.current = "";
        setTyped("");
        current.click();
        focusOpenMailboxRow();
        return;
      }
      current.click();
      return;
    }
    if (command.type === "collapse" && current?.dataset.sidebarGroup) {
      const group = current.dataset.sidebarGroup;
      if (collapsed[group]) {
        focusStop(root, root.querySelector<HTMLElement>(`[data-sidebar-stop="header:${group}"]`));
        return;
      }
      pendingFocus.current = `header:${group}`;
      setCollapsed((prev) => ({ ...prev, [group]: true }));
      return;
    }
    if (command.type === "expand" && current?.dataset.sidebarGroup) {
      const group = current.dataset.sidebarGroup;
      if (!collapsed[group]) {
        if (current.dataset.sidebarKind === "header") {
          focusStop(root, root.querySelector<HTMLElement>(`[data-sidebar-kind="item"][data-sidebar-group="${group}"]`));
        }
        return;
      }
      pendingFocus.current = `first:${group}`;
      setCollapsed((prev) => ({ ...prev, [group]: false }));
      return;
    }
    if (command.type === "back") {
      focusedRef.current = false;
      clearSidebarCursor(root);
      restoreMailFocus(restoreRef.current);
    }
  };

  const onNavKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    const root = navRef.current;
    if (!root?.contains(event.target as Node)) return;
    if (document.querySelector("[data-z8l-menu]")) return;
    if (!interactive && event.key !== "Escape") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const current = target?.closest<HTMLElement>("[data-sidebar-stop]") ?? null;
    if (isSidebarMenuKey(event)) {
      if (!current) return;
      event.preventDefault();
      event.stopPropagation();
      openSideMenu(current);
      return;
    }
    const result = sidebarKeyAction(
      readStops(root),
      current?.dataset.sidebarStop ?? null,
      {
        key: event.key,
        shift: event.shiftKey,
        meta: event.metaKey,
        alt: event.altKey,
        ctrl: event.ctrlKey,
      },
      typeBuffer.current,
      reservedTypeaheadKeys(),
    );
    if (!result.handled) return;
    typeBuffer.current = result.buffer;
    window.clearTimeout(typeTimer.current);
    setTyped(result.buffer);
    if (result.buffer) {
      typeTimer.current = window.setTimeout(() => {
        typeBuffer.current = "";
        setTyped("");
      }, 700);
    }
    event.preventDefault();
    event.stopPropagation();
    if (result.command.type === "noop") return;
    applyCommand(result.command, current);
  };

  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    const root = navRef.current;
    if (!pending || !root) return;
    pendingFocus.current = null;
    if (pending.startsWith("first:")) {
      const group = pending.slice("first:".length);
      focusStop(root, root.querySelector<HTMLElement>(`[data-sidebar-kind="item"][data-sidebar-group="${group}"]`));
      return;
    }
    focusStop(root, root.querySelector<HTMLElement>(`[data-sidebar-stop="${pending}"]`));
  }, [collapsed]);

  useLayoutEffect(() => {
    if (sidebarPreview() !== "focus") return;
    const root = navRef.current;
    if (!root) return;
    const active =
      root.querySelector<HTMLElement>('[data-sidebar-kind="item"][data-active], [data-sidebar-kind="item"][data-active="true"]') ??
      root.querySelector<HTMLElement>('[data-sidebar-kind="item"]');
    focusStop(root, active);
  }, []);

  useLayoutEffect(() => {
    if (!accountsPreview()) return;
    openSwitcher();
    // Seed once for the preview screenshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onOpenAccounts = () => openSwitcher();
    const onOpenMenu = () => {
      const root = navRef.current;
      const current =
        root?.querySelector<HTMLElement>("[data-sidebar-stop].is-kb-focus") ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement.closest<HTMLElement>("[data-sidebar-stop]")
          : null);
      if (current) openSideMenu(current);
    };
    const onCommand = (event: Event) => {
      const key = (event as CustomEvent<string>).detail;
      const root = navRef.current;
      if (!root || !key) return;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      let current = active?.closest<HTMLElement>("[data-sidebar-stop]") ?? null;
      if (!current || !root.contains(current)) {
        current =
          root.querySelector<HTMLElement>('[data-sidebar-kind="item"][data-active], [data-sidebar-kind="item"][data-active="true"]') ??
          root.querySelector<HTMLElement>('[data-sidebar-kind="item"]');
        focusStop(root, current);
      }
      const result = sidebarKeyAction(readStops(root), current?.dataset.sidebarStop ?? null, { key });
      if (result.command.type !== "noop") applyCommand(result.command, current);
    };
    window.addEventListener("z8l-open-account-switcher", onOpenAccounts);
    window.addEventListener("z8l-open-sidebar-menu", onOpenMenu);
    window.addEventListener("z8l-sidebar-command", onCommand as EventListener);
    return () => {
      window.removeEventListener("z8l-open-account-switcher", onOpenAccounts);
      window.removeEventListener("z8l-open-sidebar-menu", onOpenMenu);
      window.removeEventListener("z8l-sidebar-command", onCommand as EventListener);
    };
  });

  const onNavFocus = (event: React.FocusEvent<HTMLDivElement>) => {
    const root = navRef.current;
    if (!root) return;
    const prev = event.relatedTarget;
    if (prev instanceof HTMLElement && !root.contains(prev)) {
      restoreRef.current = prev;
    }
    focusedRef.current = true;
    const stop = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-sidebar-stop]") : null;
    if (stop && root) {
      root.querySelectorAll(".is-kb-focus").forEach((node) => {
        if (node !== stop) node.classList.remove("is-kb-focus");
      });
      stop.classList.add("is-kb-focus");
    }
    if (!open) startPeek();
  };

  const onNavBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof HTMLElement && navRef.current?.contains(next)) return;
    if (menuOpenRef.current) return;
    focusedRef.current = false;
    clearSidebarCursor(navRef.current);
    if (!open) endPeek();
  };

  const choices = accountChoices({
    uiPreview: state.uiPreview,
    dataMode: state.dataMode,
    accountName: headerName,
    accountEmail: account?.email || headerEmail,
    google: state.google ? { displayName: state.google.displayName, email: state.google.email } : null,
  });

  const chooseAccount = (choice: AccountChoice) => {
    const returnTo = switcher?.returnTo ?? null;
    setSwitcher(null);
    if (choice.action === "stay") {
      if (returnTo) focusStop(navRef.current ?? returnTo, returnTo);
      return;
    }
    if (choice.action === "google") {
      void actions().setDataMode("real");
      return;
    }
    actions().openSettings("accounts");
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
        onContextMenu={(event) => {
          const stop = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-sidebar-stop]") : null;
          if (!stop || !navRef.current?.contains(stop)) return;
          event.preventDefault();
          openSideMenu(stop, event.clientX, event.clientY);
        }}
      >
        <SidebarContent>
          <SidebarGroup className="sidebar-nav-group">
            <SidebarGroupContent className="sidebar-nav-groups">
              {z8lMode ? null : (
              <section className="sidebar-nav-well" data-sidebar-nav-group="views">
                <GroupHeading id="views" label="Go to" collapsed={Boolean(collapsed.views)} interactive={interactive} onToggle={() => toggleGroup("views")} />
                {collapsed.views ? null : (
                <SidebarMenu>
                  {TABS.map((tab) => (
                    <NavRow
                      key={tab.id}
                      stopId={`view:${tab.id}`}
                      group="views"
                      active={resolved.kind === "tab" && resolved.tab === tab.id}
                      icon={tab.id}
                      label={tab.label}
                      count={unreadCount(state, { kind: "tab", tab: tab.id })}
                      interactive={interactive}
                      onClick={() => actions().selectNav({ kind: "tab", tab: tab.id })}
                    />
                  ))}
                </SidebarMenu>
                )}
              </section>
              )}
              <section className="sidebar-nav-well" data-sidebar-nav-group="root">
                <SidebarMenu>
                  {z8lMode ? (
                    <NavRow
                      stopId="view:imbox"
                      group=""
                      active={resolved.kind === "z8l" && resolved.bucket === "imbox"}
                      icon="imbox"
                      label="Inbox"
                      count={unreadCount(state, { kind: "z8l", bucket: "imbox" })}
                      interactive={interactive}
                      onClick={() => actions().selectNav({ kind: "z8l", bucket: "imbox" })}
                    />
                  ) : null}
                  {folders.map((folder) => (
                    <NavRow
                      key={folder.id}
                      stopId={`box:${folder.id}`}
                      group=""
                      active={state.nav.kind === "mailbox" && state.nav.mailbox === folder.id}
                      icon={folder.id}
                      label={folder.label}
                      count={unreadCount(state, { kind: "mailbox", mailbox: folder.id })}
                      interactive={interactive}
                      onClick={() => actions().selectNav({ kind: "mailbox", mailbox: folder.id })}
                    />
                  ))}
                  <NavRow
                    stopId="box:snoozed"
                    group=""
                    active={state.nav.kind === "snoozed"}
                    icon="snooze"
                    label="Snoozed"
                    count={snoozedCount()}
                    interactive={interactive}
                    onClick={() => actions().selectNav({ kind: "snoozed" })}
                  />
                  <NavRow
                    stopId="box:scheduled"
                    group=""
                    active={state.nav.kind === "scheduled"}
                    icon="schedule"
                    label="Scheduled"
                    count={scheduledCount(state)}
                    interactive={interactive}
                    onClick={() => actions().selectNav({ kind: "scheduled" })}
                  />
                </SidebarMenu>
              </section>
              <section className="sidebar-nav-well" data-sidebar-nav-group="labels">
                <GroupHeading id="labels" label="Labels" collapsed={Boolean(collapsed.labels)} interactive={interactive} onToggle={() => toggleGroup("labels")} />
                {collapsed.labels ? null : state.gmailLabels.length > 0 ? (
                  <SidebarMenu>
                    {state.gmailLabels.map((label) => (
                      <NavRow
                        key={label.id}
                        stopId={`label:${label.id}`}
                        group="labels"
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
                ) : (
                  <EmptyState
                    className="sidebar-section-empty"
                    title="No labels"
                    hint={
                      <SurfaceHint
                        label="Add"
                        buttonProps={{
                          "data-sidebar-stop": "label:empty",
                          "data-sidebar-kind": "item",
                          "data-sidebar-group": "labels",
                          "data-sidebar-label": "Add label",
                          tabIndex: interactive ? 0 : -1,
                        }}
                        onClick={() => actions().openSettings("labels")}
                      />
                    }
                  />
                )}
              </section>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="sidebar-dock-wrap p-0">
          {typed ? (
            <div className="sidebar-typeahead" aria-live="polite" aria-label="Mailbox typeahead">
              <span className="sidebar-typeahead-text">{typed.toUpperCase()}</span>
            </div>
          ) : null}
          <button
            className={state.settingsOpen ? "sidebar-account-header sidebar-account-btn is-on" : "sidebar-account-header sidebar-account-btn"}
            type="button"
            onClick={() => actions().openSettings()}
            aria-label="Settings"
            title={`${headerName} · Settings`}
            data-sidebar-account=""
            data-sidebar-stop="account"
            data-sidebar-kind="account"
            data-sidebar-label={headerName}
            tabIndex={interactive ? 0 : -1}
          >
            {self ? (
              <Avatar person={self} size={24} />
            ) : (
              <span className="sidebar-account-fallback" aria-hidden>
                z
              </span>
            )}
            <div className="sidebar-account min-w-0 flex-1">
              <div className="sidebar-name">{headerName}</div>
              <div className="sidebar-email">{headerEmail}</div>
            </div>
          </button>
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
    {switcher ? (
      <ContextMenu
        x={switcher.x}
        y={switcher.y}
        placement="above"
        returnTo={switcher.returnTo}
        onClose={() => {
          menuOpenRef.current = false;
          setSwitcher(null);
          if (!open) endPeek();
        }}
      >
        {choices.map((choice) => (
          <Fragment key={choice.id}>
            {choice.id === "manage" ? <MenuDivider /> : null}
            <MenuItem
              checked={choice.checked}
              hint={choice.id === "manage" ? undefined : choice.detail}
              onClick={() => chooseAccount(choice)}
            >
              {choice.label}
            </MenuItem>
          </Fragment>
        ))}
      </ContextMenu>
    ) : null}
    {sideMenu ? (
      <ContextMenu
        x={sideMenu.x}
        y={sideMenu.y}
        returnTo={sideMenu.returnTo}
        onClose={() => {
          menuOpenRef.current = false;
          setSideMenu(null);
          if (!open) endPeek();
        }}
      >
        {sideMenu.kind === "account" ? (
          <MenuItem
            onClick={() => {
              const target = sideMenu.returnTo;
              setSideMenu(null);
              openSwitcher(target);
            }}
          >
            Switch account
          </MenuItem>
        ) : sideMenu.nav ? (
          <MenuItem
            icon={<Icon name="mailOpen" size={14} />}
            onClick={() => {
              const nav = sideMenu.nav;
              setSideMenu(null);
              if (nav) bulkMarkRead(unreadConversationIds(nav));
            }}
          >
            Mark all as read
          </MenuItem>
        ) : sideMenu.groupId ? (
          <MenuItem
            onClick={() => {
              const group = sideMenu.groupId;
              setSideMenu(null);
              if (group) toggleGroup(group);
            }}
          >
            {collapsed[sideMenu.groupId] ? "Expand section" : "Collapse section"}
          </MenuItem>
        ) : null}
      </ContextMenu>
    ) : null}
    </>
  );
});

function GroupHeading({
  id,
  label,
  collapsed,
  interactive,
  onToggle,
}: {
  id: string;
  label: string;
  collapsed: boolean;
  interactive: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="sidebar-group-toggle"
      data-sidebar-stop={`header:${id}`}
      data-sidebar-kind="header"
      data-sidebar-group={id}
      data-sidebar-label={label}
      aria-expanded={!collapsed}
      tabIndex={interactive ? 0 : -1}
      onClick={onToggle}
    >
      <span className="sidebar-group-chevron" aria-hidden>
        <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={10} />
      </span>
      {label}
    </button>
  );
}

function NavRow({
  stopId,
  group,
  active,
  icon,
  label,
  count,
  countKind = "number",
  interactive,
  onClick,
  mark,
}: {
  stopId: string;
  group: string;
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
        data-sidebar-stop={stopId}
        data-sidebar-kind="item"
        data-sidebar-group={group}
        data-sidebar-label={label}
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
