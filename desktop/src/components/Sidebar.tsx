import { loadSpaces, spaceSource, spacesActions, useSpaces } from "../spaces/spacesStore";
import { liveSpaces } from "../spaces/spaceCloud";
import { matchSpace } from "../spaces/spaceMatch";
import { SpaceThumbView } from "./spaces/spaceUi";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { EyeOff, Pencil, Plus, RefreshCw } from "lucide-react";
import { createPortal } from "react-dom";
import { accountAvatarPerson } from "../format";
import { getAppPrefs, patchAppPrefs, useAppPrefs } from "../appPrefs";
import { Icon } from "../icons";
import { eventMatchesShortcut, getBinding, isTypingTarget } from "../shortcuts";
import { focusOpenMailboxRow } from "../listFocus";
import { sidebarKeyAction, type SidebarCommand, type SidebarStop } from "../sidebarNav";
import { rememberSurfaceFocus } from "../surfaceFocus";
import { FOLDERS, TABS, actions, dropHeldLocalLabel, draftCount, holdLocalLabel, scheduledCount, todoCount, unreadConversationIds, unreadCount, useDeferredAppPick, useListInputsVersion } from "../store";
import { foldedInboxTabs } from "../hiddenNotice";
import { markReadSweeps } from "../markReadQuery";
import { resolveTodoLabelId, sidebarUserLabels, sidebarVisibleLabels } from "../todo";
import {
  applyNestedLabelName,
  insertDraggedSibling,
  labelDropHit,
  nextNameForLabelDrop,
  orderLabelTree,
  placeLabelInOrder,
  renamedLabelPath,
  siblingIdsForParent,
  type LabelDropHit,
  type LabelNestApi,
} from "../labelNest";
import {
  buildLabelTree,
  flattenLabelTree,
  labelDisplayPath,
  labelLeaf,
  labelParentName,
} from "../labelTree";
import { bindSidebarDragHover } from "../sidebarDragHover";
import { pushActionToast } from "../actionToast";
import {
  autoReadMenu,
  autoReadOn,
  optimisticAutoRead,
  UNREAD_AUTO_READ,
  type AutoReadStatus,
  type AutoReadTarget,
} from "../autoReadMenu";
import { desktopAPI, type SyncPart } from "../desktopApi";
import { SidebarUpdateCard } from "./SidebarUpdateCard";
import { bulkMarkRead } from "../threadBulk";
import type { GmailLabel, InboxTab, Mailbox, Nav } from "../types";
import { indexPassSettled, localCapabilities, localIndexActivity, subscribeCapabilities, type IndexActivity } from "../localSearch/port";
import { setSidebarSections } from "../sidebarSections";
import { SEND_UNDO_MS, undoHairlineDelayMs } from "../sendMotion";
import { snoozedCount } from "../snooze";
import { syncFillPercent, syncFillTip, type SyncFillTipInput } from "../backfillPlan";
import { defaultInboxNav, resolveNav } from "../inboxSort";
import {
  DEFAULT_SIDEBAR_MAILBOXES,
  DEFAULT_SIDEBAR_SECTIONS,
  orderSidebarSections,
  mergeSidebarOrder,
  moveSidebarItem,
  orderSidebarItems,
  navAfterHiding,
  sidebarItemPatch,
  sidebarDropEdge,
  sidebarDropIndex,
  sidebarItemOn,
  sidebarPage,
  sidebarRowShown,
} from "../sidebarOrder";
import { sidebarPreview } from "../uiPreview";
import { VERTICAL_LAYOUT } from "../verticalLayout";
import { useVerticalLayout } from "../verticalSession";
import { Avatar } from "./Avatar";
import hubspotIcon from "../assets/hubspot.webp";
import gohighlevelIcon from "../assets/gohighlevel.svg";
import { refreshGoHighLevelStatus, useGoHighLevel } from "../gohighlevelStore";
import { refreshHubSpotApi, useHubSpot } from "../hubspotStore";
import { isUiPreviewEnv } from "../uiPreview";
import { ContextMenu, MenuDivider, MenuItem, MenuSubmenu, restoreContextMenuFocus } from "./ContextMenu";
import { LabelTagIcon } from "./LabelTag";
import { LabelColorPicker, LabelDeleteDialog, LabelShortcutDialog } from "./LabelDialogs";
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

type ReorderGroup = "root" | "labels" | "spaces" | "sections";

type ReorderSession = {
  id: string;
  group: ReorderGroup;
  pointerId: number;
  startY: number;
  active: boolean;
  toIndex: number;
  clientX: number;
  clientY: number;
  labelDrop: LabelDropHit | null;
};

type ReorderVisual = {
  id: string;
  group: ReorderGroup;
  toIndex: number;
  labelDrop: LabelDropHit | null;
};

function labelNestApi(): LabelNestApi {
  const store = actions() as ReturnType<typeof actions> & {
    nestUserLabel?: (id: string, nextName: string) => Promise<void>;
  };
  return {
    createUserLabel: (name) => store.createUserLabel(name),
    renameUserLabel: (id, name) => store.renameUserLabel(id, name),
    nestUserLabel: store.nestUserLabel,
  };
}

function isInboxTab(id: string): id is InboxTab {
  return id === "primary" || id === "social" || id === "promotions" || id === "updates" || id === "forums";
}

function isMailbox(id: string): id is Mailbox {
  return id === "sent" || id === "drafts" || id === "trash" || id === "spam" || id === "archive";
}

/** The list behind a sidebar row, so Mark all as read stays inside that row. */
function navForSidebarStop(stopId: string): Nav | null {
  if (stopId === "view:unread") return { kind: "unread" };
  if (stopId === "view:waiting") return { kind: "waiting" };
  if (stopId === "view:todo") return { kind: "todo" };
  if (stopId.startsWith("view:")) {
    const id = stopId.slice("view:".length);
    if (isInboxTab(id)) return { kind: "tab", tab: id };
    return null;
  }
  if (stopId === "box:all") return { kind: "all" };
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

/** Rows with a page entry that isn't locked get "Hide from sidebar". */
function hideableStop(el: HTMLElement): boolean {
  const id = el.dataset.sidebarStop ?? "";
  const page = sidebarPage(id);
  return Boolean(page && !page.lock);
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

/** One character of a changing number. Only the digit that changed blurs out and the new one blurs in. */
function BlurDigit({ char }: { char: string }) {
  const mounted = useRef(false);
  const shown = useRef(char);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [current, setCurrent] = useState(char);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      shown.current = char;
      return;
    }
    if (shown.current === char) return;
    const previous = shown.current;
    shown.current = char;
    setLeaving(previous);
    setCurrent(char);
    const timer = window.setTimeout(() => setLeaving(null), 460);
    return () => window.clearTimeout(timer);
  }, [char]);
  const sep = char === "," || char === ".";
  return (
    <span className={sep ? "sidebar-sync-digit is-sep" : "sidebar-sync-digit"}>
      {leaving != null ? <span className="sidebar-sync-digit-out">{leaving}</span> : null}
      <span key={current} className="sidebar-sync-digit-in">
        {current}
      </span>
    </span>
  );
}

/** Digits stay in their places. A new place slides in on the left when the count gains a digit. */
function BlurValue({ text }: { text: string }) {
  const chars = [...text];
  return (
    <span className="sidebar-sync-value">
      {chars.map((char, index) => (
        <BlurDigit key={chars.length - index} char={char} />
      ))}
    </span>
  );
}

const INDEX_DONE_HOLD_MS = 700;
const INDEX_DONE_SHOW_MS = 3200;

/**
 * Keeps the bar up through a brief finish/restart, then plays the completion state once the pass
 * stays finished. `settled` is false while the pass is open or mail is still arriving, so a
 * catch-up to the current on-disk count does not flash "Indexing complete".
 */
function useIndexChrome(
  activity: IndexActivity | null,
  settled: boolean,
  connected: boolean,
): { kind: "progress"; activity: IndexActivity } | { kind: "done" } | { kind: "off" } {
  const last = useRef<IndexActivity | null>(null);
  const [phase, setPhase] = useState<"off" | "settling" | "done">("off");
  if (activity) last.current = activity;
  useLayoutEffect(() => {
    if (activity || !settled) {
      setPhase("off");
      return;
    }
    if (!last.current) return;
    setPhase("settling");
    const toDone = window.setTimeout(() => setPhase("done"), INDEX_DONE_HOLD_MS);
    const toOff = window.setTimeout(() => {
      last.current = null;
      setPhase("off");
    }, INDEX_DONE_HOLD_MS + INDEX_DONE_SHOW_MS);
    return () => {
      window.clearTimeout(toDone);
      window.clearTimeout(toOff);
    };
  }, [activity, settled]);
  if (activity) return { kind: "progress", activity };
  if (!settled && connected && last.current) return { kind: "progress", activity: last.current };
  if (phase === "settling" && last.current) return { kind: "progress", activity: last.current };
  if (phase === "done" && settled) return { kind: "done" };
  return { kind: "off" };
}

function SidebarIndexSlot({ activity, settled, connected }: { activity: IndexActivity | null; settled: boolean; connected: boolean }) {
  const chrome = useIndexChrome(activity, settled, connected);
  if (chrome.kind === "progress") return <SidebarIndex activity={chrome.activity} />;
  if (chrome.kind === "done") return <SidebarIndexDone />;
  return null;
}

function SidebarIndex({ activity }: { activity: IndexActivity }) {
  const pct = activity.percent;
  const count = activity.threads.toLocaleString("en-US");
  const goal = activity.goal > 0 ? activity.goal.toLocaleString("en-US") : "";
  const detail = goal ? `${count} of ${goal} threads` : `${count} ${activity.threads === 1 ? "thread" : "threads"} indexed`;
  const aim = goal ? "stored on this Mac" : "Counting what’s on this Mac";
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null);
  return (
    <div
      className="sidebar-sync is-indexing"
      role="progressbar"
      aria-label="Indexing mail"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={goal ? `${pct} percent. Indexing mail. ${detail} ${aim}.` : `${pct} percent. Indexing mail. ${detail}. ${aim}.`}
      onMouseEnter={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setAnchor({ left: rect.left, top: rect.top });
      }}
      onMouseLeave={() => setAnchor(null)}
    >
      <span className="sidebar-sync-row">
        <span className="sidebar-sync-label">Indexing</span>
        <span className="sidebar-sync-stats">
          <span className="sidebar-sync-pct">
            <BlurValue text={String(pct)} />
            <span className="sidebar-sync-digit is-unit" aria-hidden>
              <span className="sidebar-sync-digit-in is-still">%</span>
            </span>
          </span>
        </span>
      </span>
      <span className="sidebar-sync-track">
        <span style={{ width: `${Math.max(pct, 2)}%` }} />
      </span>
      {anchor
        ? createPortal(
            <div className="sidebar-sync-tip" style={{ left: anchor.left, top: anchor.top }} role="tooltip">
              <strong>Indexing mail for search</strong>
              <span>{detail}</span>
              <span>{aim}</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function SidebarIndexDone() {
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null);
  return (
    <div
      className="sidebar-sync is-indexing is-index-done"
      role="status"
      aria-live="polite"
      onMouseEnter={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setAnchor({ left: rect.left, top: rect.top });
      }}
      onMouseLeave={() => setAnchor(null)}
    >
      <span className="sidebar-sync-row">
        <span className="sidebar-sync-label">Indexing complete</span>
        <span className="sidebar-index-check" aria-hidden>
          <svg viewBox="0 0 16 16" width="12" height="12">
            <path d="M3.5 8.4 6.4 11.3 12.5 4.7" />
          </svg>
        </span>
      </span>
      <span className="sidebar-sync-track">
        <span style={{ width: "100%" }} />
      </span>
      {anchor
        ? createPortal(
            <div className="sidebar-sync-tip" style={{ left: anchor.left, top: anchor.top }} role="tooltip">
              <strong>Indexing complete</strong>
              <span>Search is up to date</span>
              <span>Everything stored on this Mac</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function SidebarSync({ fill }: { fill: SyncFillTipInput }) {
  const pct = syncFillPercent(fill);
  const tip = syncFillTip(fill);
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null);
  return (
    <div
      className="sidebar-sync"
      role="progressbar"
      aria-label="Syncing mail"
      aria-valuemin={pct == null ? undefined : 0}
      aria-valuemax={pct == null ? undefined : 100}
      aria-valuenow={pct ?? undefined}
      aria-valuetext={pct == null ? `${tip.title}. ${tip.detail}. ${tip.aim}.` : `${pct} percent. ${tip.title}. ${tip.detail}. ${tip.aim}.`}
      onMouseEnter={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setAnchor({ left: rect.left, top: rect.top });
      }}
      onMouseLeave={() => setAnchor(null)}
    >
      <span className="sidebar-sync-row">
        <span className="sidebar-sync-label">Syncing</span>
        {pct != null ? (
          <span className="sidebar-sync-stats">
            <span className="sidebar-sync-pct">
              <BlurValue text={String(pct)} />
              <span className="sidebar-sync-digit is-unit" aria-hidden>
                <span className="sidebar-sync-digit-in is-still">%</span>
              </span>
            </span>
          </span>
        ) : null}
      </span>
      <span className={pct == null ? "sidebar-sync-track is-open" : "sidebar-sync-track"}>
        <span style={pct == null ? undefined : { width: `${pct}%` }} />
      </span>
      {anchor
        ? createPortal(
            <div className="sidebar-sync-tip" style={{ left: anchor.left, top: anchor.top }} role="tooltip">
              <strong>{tip.title}</strong>
              <span>{tip.detail}</span>
              <span>{tip.aim}</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function SidebarSendQueue({
  queued,
  sending,
  failed,
  undoIDs,
  undoUntil,
  floating = false,
  visible = true,
}: {
  queued: number;
  sending: number;
  failed: number;
  undoIDs: readonly string[];
  undoUntil: Record<string, number>;
  /** Pill centered on the thread list, shown only while the sidebar is closed. */
  floating?: boolean;
  visible?: boolean;
}) {
  const soonestUndo = undoIDs.reduce((soonest, id) => {
    const until = undoUntil[id] ?? 0;
    if (until <= 0) return soonest;
    return soonest === 0 ? until : Math.min(soonest, until);
  }, 0);
  const phase = failed > 0 ? "is-failed" : sending > 0 ? "is-sending" : "is-queued";
  const label =
    failed > 0
      ? failed === 1
        ? "A send may not have gone through. Your draft is restored — check Sent before resending."
        : `${failed} sends may not have gone through. Your drafts are restored — check Sent before resending.`
      : sending > 0
        ? sending === 1
          ? "Sending…"
          : `Sending ${sending}…`
        : queued === 1
          ? "Queued"
          : `Queued ${queued}`;
  const tabIndex = visible ? 0 : -1;
  return (
    <div
      className={`sidebar-send-queue ${phase}${floating ? " is-floating" : ""}${floating && visible ? " is-visible" : ""}`}
      role="status"
      aria-label={label}
      aria-hidden={!visible}
      inert={!visible}
    >
      {queued > 0 && soonestUndo > 0 ? (
        <span className="sidebar-send-queue-track" aria-hidden>
          <span
            key={`${undoIDs.at(-1) ?? "undo"}:${soonestUndo}`}
            className="sidebar-send-queue-hairline"
            style={{
              animationDuration: `${SEND_UNDO_MS}ms`,
              animationDelay: `${undoHairlineDelayMs(soonestUndo)}ms`,
            }}
          />
        </span>
      ) : sending > 0 ? (
        <span className="sidebar-send-queue-spin" aria-hidden />
      ) : null}
      {queued > 0 ? (
        <span className="sidebar-send-queue-actions">
          <button
            type="button"
            className="sidebar-send-queue-btn"
            tabIndex={tabIndex}
            onClick={() => {
              const id = undoIDs.at(-1);
              if (id) actions().unsend(id);
            }}
          >
            Unsend
          </button>
          <button type="button" className="sidebar-send-queue-btn" tabIndex={tabIndex} onClick={() => actions().flushSendQueue()}>
            Send now
          </button>
        </span>
      ) : failed > 0 ? (
        <span className="sidebar-send-queue-actions">
          <span className="sidebar-send-queue-label">{label}</span>
          <button
            type="button"
            className="sidebar-send-queue-btn"
            onClick={() => {
              actions().selectNav({ kind: "mailbox", mailbox: "drafts" });
              actions().dismissFailedSends();
            }}
          >
            View draft
          </button>
          <button
            type="button"
            className="sidebar-send-queue-btn"
            aria-label="Dismiss restored draft notice"
            onClick={() => actions().dismissFailedSends()}
          >
            Dismiss
          </button>
        </span>
      ) : (
        <span className="sidebar-send-queue-label">{label}</span>
      )}
    </div>
  );
}

const SIDEBAR_KEYS = [
  "account",
  "google",
  "people",
  "nav",
  "syncLabel",
  "uiPreview",
  "gmailLabels",
  "settingsOpen",
  "spacesOpen",
  "hubspotOpen",
  "gohighlevelOpen",
  "conversations",
  "messages",
  "accountUnread",
  "labelCounts",
  "labelHotkeys",
  "listFill",
  "sendQueue",
  "queuedSendIDs",
  "queuedSendUntil",
  "undoSendIDs",
] as const;

export const Sidebar = memo(function Sidebar() {
  const state = useDeferredAppPick(SIDEBAR_KEYS);
  useListInputsVersion();
  const account = state.account;
  const { open, openMobile, isMobile } = useSidebar();
  const prefs = useAppPrefs();
  const resolved = resolveNav(state.nav, prefs.inboxSortMode);
  const self = accountAvatarPerson(account, state.google, state.people);
  const headerName = account?.displayName ?? (state.google?.displayName || "z8l");
  const indexCaps = useSyncExternalStore(subscribeCapabilities, localCapabilities, localCapabilities);
  const indexConnected = !state.uiPreview && indexCaps.fts;
  const indexActivity = state.uiPreview ? null : localIndexActivity(indexCaps);
  // Mail still arriving (the sync label, or the older-mail bar) will raise the index goal again.
  const indexSettled = indexConnected && indexPassSettled(indexCaps) && !state.syncLabel && state.listFill == null;
  const headerEmail =
    state.syncLabel ||
    account?.email ||
    (state.uiPreview ? "UI preview" : "Connect Google in Accounts");
  const canSync = Boolean(state.google) && !state.uiPreview && !state.syncLabel;
  const showSyncOptions = canSync || (state.uiPreview && !state.syncLabel);
  const syncTitle = state.syncLabel
    ? state.syncLabel
    : state.uiPreview
      ? "Preview"
      : state.google
        ? "Check for new mail"
        : "Sign in to sync";
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setSidebarSections({
      labelsCollapsed: Boolean(collapsed.labels),
      spacesCollapsed: Boolean(collapsed.spaces),
    });
  }, [collapsed.labels, collapsed.spaces]);
  const [autoRead, setAutoRead] = useState<AutoReadStatus>({ categories: [], labelIds: [] });
  const [sideMenu, setSideMenu] = useState<{
    x: number;
    y: number;
    returnTo: HTMLElement;
    kind: "header" | "item" | "account";
    groupId: string | null;
    nav: Nav | null;
  } | null>(null);
  const [accountMenu, setAccountMenu] = useState<{ x: number; y: number } | null>(null);
  const accountBtnRef = useRef<HTMLButtonElement>(null);
  const [pendingLabelDelete, setPendingLabelDelete] = useState<GmailLabel | null>(null);
  const [colorLabel, setColorLabel] = useState<GmailLabel | null>(null);
  const [shortcutLabel, setShortcutLabel] = useState<GmailLabel | null>(null);
  const [renamingLabel, setRenamingLabel] = useState<{ id: string; fresh: boolean } | null>(null);
  useEffect(() => {
    const id = renamingLabel?.id;
    if (!id?.startsWith("local-")) return;
    holdLocalLabel(id);
    return () => dropHeldLocalLabel(id);
  }, [renamingLabel?.id]);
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
  const accountEmail = account?.email ?? "";
  useEffect(() => {
    const api = desktopAPI();
    if (!api?.autoReadFilters) return;
    let live = true;
    void api.autoReadFilters().then((status) => {
      if (live && status) setAutoRead(status);
    }).catch(() => {});
    return () => {
      live = false;
    };
  }, [accountEmail]);

  const toggleAutoRead = (target: AutoReadTarget, on: boolean, name: string) => {
    const prev = autoRead;
    setAutoRead(optimisticAutoRead(prev, target, on));
    setSideMenu(null);
    const api = desktopAPI();
    if (!api?.setAutoRead) {
      setAutoRead(prev);
      return;
    }
    void api.setAutoRead(target, on).then((result) => {
      if (!result) return;
      if (!result.ok) {
        setAutoRead(prev);
        pushActionToast({ verb: result.error, undoable: false, tone: "error" });
        return;
      }
      setAutoRead(result.status);
      pushActionToast({
        verb: on ? `New ${name} mail arrives read` : `New ${name} mail stays unread`,
        undoable: false,
      });
    }).catch(() => {
      setAutoRead(prev);
      pushActionToast({ verb: "Couldn’t update the filter", undoable: false, tone: "error" });
    });
  };

  const peekLeave = useRef(0);
  const peekExit = useRef(0);
  const reorderRef = useRef<ReorderSession | null>(null);
  const suppressNavClick = useRef(false);
  const [reorder, setReorder] = useState<ReorderVisual | null>(null);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = Boolean(sideMenu) || Boolean(accountMenu);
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
    if (open || sideMenu) return;
    const active = document.activeElement;
    if (active instanceof Node && navRef.current?.contains(active)) return;
    focusedRef.current = false;
    if (peekingRef.current) endPeek();
  }, [open, sideMenu]);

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
      if (document.querySelector(".label-delete-dialog")) return;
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

  const peekAt = (x: number, y: number, target?: Node | null) => {
    const wrap = document.querySelector("[data-slot='sidebar-wrapper']");
    const sidebar = document.querySelector("[data-slot='sidebar-container']");
    const rect = wrap?.getBoundingClientRect();
    const holdWidth = sidebarWidth + 16;
    const inZone =
      !!rect && y >= rect.top && y <= rect.bottom && x <= rect.left + (peekingRef.current ? holdWidth : 28);
    const box = sidebar?.getBoundingClientRect();
    const overPanel = !!box && box.width >= 8 && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    if (menuOpenRef.current) {
      startPeek();
      return;
    }
    if (inZone || overPanel || (target && sidebar?.contains(target)) || focusedRef.current) {
      if (peekLockedRef.current && !focusedRef.current) return;
      startPeek();
      return;
    }
    peekLockedRef.current = false;
    if (peekingRef.current) endPeek();
  };

  useEffect(() => {
    if (open) return;
    const onMove = (event: PointerEvent) => {
      peekAt(event.clientX, event.clientY, event.target as Node | null);
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    return () => document.removeEventListener("pointermove", onMove);
  }, [open, sidebarWidth]);

  useEffect(() => {
    return bindSidebarDragHover((point) => {
      const hit = document.elementFromPoint(point.x, point.y);
      if (hit?.closest("[data-sidebar-nav-group='labels']")) {
        setCollapsed((prev) => (prev.labels ? { ...prev, labels: false } : prev));
      }
      if (open) return;
      peekAt(point.x, point.y);
    });
  }, [open, sidebarWidth]);

  const openSideMenu = (el: HTMLElement, x?: number, y?: number) => {
    const rect = el.getBoundingClientRect();
    const kind = el.dataset.sidebarKind;
    const itemKind = kind === "header" ? kind : "item";
    if (kind === "account") return;
    const nav = itemKind === "item" ? navForSidebarStop(el.dataset.sidebarStop ?? "") : null;
    // External-inbox rows have no Nav; they still get a menu (Hide from sidebar).
    if (itemKind === "item" && !nav && !hideableStop(el)) return;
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

  /** Move a whole sidebar section (External / Spaces / Labels) one slot. */
  const moveSection = (id: string, dir: -1 | 1) => {
    const nav = navRef.current;
    if (!nav) return;
    const ids = [...nav.querySelectorAll<HTMLElement>('[data-reorder-group="sections"]')]
      .map((row) => row.dataset.reorderId)
      .filter((item): item is string => Boolean(item));
    const from = ids.indexOf(id);
    const to = from + dir;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const moved = [...ids];
    [moved[from], moved[to]] = [moved[to], moved[from]];
    patchAppPrefs({
      sidebarSectionOrder: mergeSidebarOrder(getAppPrefs().sidebarSectionOrder, DEFAULT_SIDEBAR_SECTIONS, moved),
    });
    pendingFocus.current = `header:${id}`;
  };

  const onNavKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (isTypingTarget(event.target)) return;
    const root = navRef.current;
    if (!root?.contains(event.target as Node)) return;
    if (document.querySelector("[data-z8l-menu]")) return;
    if (!interactive && event.key !== "Escape") return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest(".sidebar-update")) return;
    const current = target?.closest<HTMLElement>("[data-sidebar-stop]") ?? null;
    // Move-section shortcut on a section head moves the whole section (keyboard drag).
    const sectionDir = eventMatchesShortcut(event, "sidebarSectionUp")
      ? -1
      : eventMatchesShortcut(event, "sidebarSectionDown")
        ? 1
        : 0;
    if (
      sectionDir !== 0 &&
      current?.dataset.sidebarKind === "header" &&
      current.dataset.sidebarGroup &&
      (DEFAULT_SIDEBAR_SECTIONS as readonly string[]).includes(current.dataset.sidebarGroup)
    ) {
      event.preventDefault();
      event.stopPropagation();
      moveSection(current.dataset.sidebarGroup, sectionDir as -1 | 1);
      return;
    }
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
  }, [collapsed, prefs.sidebarSectionOrder]);

  useLayoutEffect(() => {
    if (sidebarPreview() !== "focus") return;
    const root = navRef.current;
    if (!root) return;
    const active =
      root.querySelector<HTMLElement>('[data-sidebar-kind="item"][data-active], [data-sidebar-kind="item"][data-active="true"]') ??
      root.querySelector<HTMLElement>('[data-sidebar-kind="item"]');
    focusStop(root, active);
  }, []);


  useEffect(() => {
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
    window.addEventListener("z8l-open-sidebar-menu", onOpenMenu);
    window.addEventListener("z8l-sidebar-command", onCommand as EventListener);
    return () => {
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

  const finishReorderListeners = useRef<(() => void) | null>(null);

  const measureDrop = (group: ReorderGroup, clientY: number) => {
    const nav = navRef.current;
    if (!nav) return 0;
    const rows =
      group === "sections"
        ? [...nav.querySelectorAll<HTMLElement>('[data-reorder-group="sections"] .sidebar-group-toggle')]
        : [...nav.querySelectorAll<HTMLElement>(`[data-reorder-group="${group}"]`)];
    return sidebarDropIndex(
      rows.map((row) => {
        const rect = row.getBoundingClientRect();
        return { top: rect.top, height: rect.height };
      }),
      clientY,
    );
  };

  const measureLabelDrop = (clientX: number, clientY: number): LabelDropHit => {
    const nav = navRef.current;
    if (!nav) return { kind: "root", targetId: null };
    const hit = document.elementFromPoint(clientX, clientY);
    const overRoot = Boolean(
      hit?.closest("[data-sidebar-nav-group='labels']") && !hit.closest("[data-reorder-group='labels']"),
    );
    const rows = [...nav.querySelectorAll<HTMLElement>('[data-reorder-group="labels"]')].flatMap((row) => {
      const id = row.dataset.reorderId;
      if (!id) return [];
      const rect = row.getBoundingClientRect();
      return [{ id, top: rect.top, height: rect.height }];
    });
    return labelDropHit(rows, clientY, overRoot);
  };

  const commitReorder = (session: ReorderSession) => {
    const nav = navRef.current;
    if (!nav) return;
    if (session.group === "labels") {
      commitLabelDrop(session);
      return;
    }
    const ids = [...nav.querySelectorAll<HTMLElement>(`[data-reorder-group="${session.group}"]`)]
      .map((row) => row.dataset.reorderId)
      .filter((id): id is string => Boolean(id));
    const moved = moveSidebarItem(ids, session.id, session.toIndex);
    if (moved.join("\0") === ids.join("\0")) return;
    if (session.group === "root") {
      patchAppPrefs({
        sidebarMailboxOrder: mergeSidebarOrder(getAppPrefs().sidebarMailboxOrder, DEFAULT_SIDEBAR_MAILBOXES, moved),
      });
      return;
    }
    if (session.group === "spaces") {
      spacesActions.reorder(moved);
      return;
    }
    if (session.group === "sections") {
      patchAppPrefs({
        sidebarSectionOrder: mergeSidebarOrder(getAppPrefs().sidebarSectionOrder, DEFAULT_SIDEBAR_SECTIONS, moved),
      });
      return;
    }
    patchAppPrefs({ sidebarLabelOrder: moved });
  };

  const commitLabelDrop = (session: ReorderSession) => {
    const labels = orderSidebarItems(
      sidebarUserLabels(state.gmailLabels),
      getAppPrefs().sidebarLabelOrder,
      (label) => label.id,
    );
    const drag = labels.find((label) => label.id === session.id);
    const hit = session.labelDrop ?? measureLabelDrop(session.clientX, session.clientY);
    if (!drag) return;
    const nextName = nextNameForLabelDrop(drag.name, hit, labels);
    if (!nextName) return;

    const destParent =
      hit.kind === "root"
        ? null
        : hit.kind === "nest"
          ? labels.find((label) => label.id === hit.targetId)?.name ?? null
          : labelParentName(labels.find((label) => label.id === hit.targetId)?.name ?? "");
    const parentChanged = nextName !== drag.name;
    const destSiblings = siblingIdsForParent(
      labels.map((label) => (label.id === drag.id ? { ...label, name: nextName } : label)),
      destParent ?? null,
    );
    const siblingsWithDrag = destSiblings.includes(drag.id) ? destSiblings : [...destSiblings, drag.id];
    const nextSiblingIds =
      hit.kind === "sibling"
        ? insertDraggedSibling(siblingsWithDrag, drag.id, hit.targetId, hit.edge)
        : siblingsWithDrag;
    const allIds = labels.map((label) => label.id);
    patchAppPrefs({
      sidebarLabelOrder: placeLabelInOrder(getAppPrefs().sidebarLabelOrder, allIds, drag.id, nextSiblingIds),
    });

    if (hit.kind === "nest") {
      const collapsed = getAppPrefs().collapsedLabelIds.filter((id) => id !== hit.targetId);
      if (collapsed.length !== getAppPrefs().collapsedLabelIds.length) {
        patchAppPrefs({ collapsedLabelIds: collapsed });
      }
    }

    if (!parentChanged) return;
    void applyNestedLabelName(drag.id, nextName, labels, labelNestApi()).catch((error: unknown) => {
      pushActionToast({
        verb: error instanceof Error ? error.message : "Couldn’t move the label",
        undoable: false,
        tone: "error",
      });
    });
  };

  const holdSuppressedClick = () => {
    suppressNavClick.current = true;
    window.setTimeout(() => {
      suppressNavClick.current = false;
    }, 0);
  };

  const onReorderPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, id: string, group: ReorderGroup) => {
    if (event.button !== 0 || !interactive) return;
    finishReorderListeners.current?.();
    const session: ReorderSession = {
      id,
      group,
      pointerId: event.pointerId,
      startY: event.clientY,
      active: false,
      toIndex: 0,
      clientX: event.clientX,
      clientY: event.clientY,
      labelDrop: null,
    };
    reorderRef.current = session;
    let sawPointer = false;

    const handleMove = (clientX: number, clientY: number, pointerId: number) => {
      if (reorderRef.current !== session || pointerId !== session.pointerId) return;
      if (!session.active) {
        if (Math.abs(clientY - session.startY) < 5) return;
        session.active = true;
        window.getSelection()?.removeAllRanges();
      }
      session.clientX = clientX;
      session.clientY = clientY;
      if (session.group === "labels") {
        const labelDrop = measureLabelDrop(clientX, clientY);
        session.labelDrop = labelDrop;
        setReorder((prev) =>
          prev &&
          prev.id === session.id &&
          prev.group === session.group &&
          prev.labelDrop?.kind === labelDrop.kind &&
          prev.labelDrop.targetId === labelDrop.targetId &&
          (labelDrop.kind !== "sibling" || (prev.labelDrop.kind === "sibling" && prev.labelDrop.edge === labelDrop.edge))
            ? prev
            : { id: session.id, group: session.group, toIndex: 0, labelDrop },
        );
        return;
      }
      const toIndex = measureDrop(session.group, clientY);
      session.toIndex = toIndex;
      setReorder((prev) =>
        prev && prev.id === session.id && prev.group === session.group && prev.toIndex === toIndex
          ? prev
          : { id: session.id, group: session.group, toIndex, labelDrop: null },
      );
    };

    const finish = (pointerId: number, commit: boolean) => {
      if (reorderRef.current !== session || pointerId !== session.pointerId) return;
      teardown();
      reorderRef.current = null;
      setReorder(null);
      if (!session.active) return;
      if (!commit) {
        holdSuppressedClick();
        return;
      }
      holdSuppressedClick();
      commitReorder(session);
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerId !== session.pointerId) return;
      sawPointer = true;
      ev.preventDefault();
      handleMove(ev.clientX, ev.clientY, ev.pointerId);
    };
    const onPointerUp = (ev: PointerEvent) => {
      if (ev.pointerId !== session.pointerId) return;
      sawPointer = true;
      session.clientX = ev.clientX;
      session.clientY = ev.clientY;
      if (session.group === "labels") session.labelDrop = measureLabelDrop(ev.clientX, ev.clientY);
      finish(ev.pointerId, true);
    };
    const onPointerCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== session.pointerId) return;
      sawPointer = true;
      finish(ev.pointerId, false);
    };
    const onMouseMove = (ev: MouseEvent) => {
      if (sawPointer) return;
      handleMove(ev.clientX, ev.clientY, session.pointerId);
    };
    const onMouseUp = () => {
      if (sawPointer) return;
      finish(session.pointerId, true);
    };

    const teardown = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      if (finishReorderListeners.current === teardown) finishReorderListeners.current = null;
    };
    finishReorderListeners.current = teardown;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const shown = (id: string) => sidebarItemOn(prefs.sidebarItems, id);
  const liveSpaceList = useSpaces((s) => s.spaces);
  const selectedSpaceId = useSpaces((s) => s.selectedId);
  const spaces = useMemo(() => liveSpaces(liveSpaceList), [liveSpaceList]);
  const spaceUnread = useMemo(() => {
    const counts = new Map<string, number>();
    if (!spaces.length) return counts;
    const source = spaceSource();
    for (const space of spaces) {
      let unread = 0;
      for (const thread of matchSpace(space, source).threads) if (thread.unread) unread += 1;
      if (unread) counts.set(space.id, unread);
    }
    return counts;
  }, [spaces, state.conversations, state.messages, state.gmailLabels, state.account]);
  useEffect(() => {
    void loadSpaces();
    refreshHubSpotApi();
    void refreshGoHighLevelStatus();
    // UI preview screenshots: ?hubspotEmails=home|search|detail opens the page.
    if (isUiPreviewEnv() && new URLSearchParams(window.location.search).has("hubspotEmails")) {
      actions().openHubSpotEmails();
    }
    if (isUiPreviewEnv() && new URLSearchParams(window.location.search).has("gohighlevel")) {
      actions().openGoHighLevel();
    }
  }, []);
  const hubspot = useHubSpot();
  // Independent of BCC tracking: the page exists only when CRM history/search
  // is opted in (or in UI preview, for screenshots/fixtures).
  const hubSpotAvailable = hubspot.historyEnabled || isUiPreviewEnv();
  // Settings › Sidebar can hide the row even while CRM history stays on.
  const showHubSpotEmails = hubSpotAvailable && shown("external:hubspot");
  const gohighlevel = useGoHighLevel();
  // Same opt-in as contact-page history; independent of logging sent mail.
  const goHighLevelAvailable = gohighlevel.historyEnabled || isUiPreviewEnv();
  const showGoHighLevel = goHighLevelAvailable && shown("external:gohighlevel");
  const showExternal = showHubSpotEmails || showGoHighLevel;
  const addSpace = () => {
    spacesActions.create();
    actions().openSpaces();
    if (collapsed.spaces) setCollapsed((prev) => ({ ...prev, spaces: false }));
  };
  const addLabel = () => {
    const name = nextLabelName(state.gmailLabels);
    if (collapsed.labels) setCollapsed((prev) => ({ ...prev, labels: false }));
    void actions()
      .createUserLabel(name, { sync: false })
      .then((label) => {
        actions().selectNav({ kind: "label", id: label.id });
        setRenamingLabel({ id: label.id, fresh: true });
      })
      .catch((error: unknown) => {
        pushActionToast({
          verb: error instanceof Error ? error.message : "Couldn’t add the label",
          undoable: false,
          tone: "error",
        });
      });
  };
  const mailboxItems = orderSidebarItems(
    [
      {
        id: "box:all",
        icon: "allMail" as const,
        label: "All Mail",
        count: 0,
        active: resolved.kind === "all",
        onSelect: () => actions().selectNav({ kind: "all" }),
      },
      ...["primary", "updates", "social", "promotions", "forums"].flatMap((id) => {
        const tab = TABS.find((item) => item.id === id)!;
        type MailboxIcon = Parameters<typeof Icon>[0]["name"];
        const rows: {
          id: string;
          icon: MailboxIcon;
          label: string;
          count: number;
          active: boolean;
          onSelect: () => void;
        }[] = [
          {
            id: `view:${tab.id}`,
            icon: tab.id,
            label: tab.id === "primary" ? "Inbox" : tab.label,
            count: unreadCount(state, { kind: "tab", tab: tab.id }),
            active: resolved.kind === "tab" && resolved.tab === tab.id,
            onSelect: () => actions().selectNav({ kind: "tab", tab: tab.id }),
          },
        ];
        if (tab.id === "primary") {
          rows.push({
            id: "view:todo",
            icon: "todoList",
            label: "To do",
            count: todoCount(state),
            active: resolved.kind === "todo",
            onSelect: () => actions().selectNav({ kind: "todo" }),
          });
        }
        return rows;
      }),
      ...(prefs.legacySentMailbox
        ? [
            {
              id: "box:sent",
              icon: "sent" as const,
              label: "Sent",
              count: unreadCount(state, { kind: "mailbox", mailbox: "sent" }),
              active: state.nav.kind === "mailbox" && state.nav.mailbox === "sent",
              onSelect: () => actions().selectNav({ kind: "mailbox", mailbox: "sent" }),
            },
          ]
        : []),
      ...FOLDERS.map((folder) => ({
        id: `box:${folder.id}`,
        icon: folder.id,
        label: folder.label,
        count: folder.id === "drafts" ? draftCount(state) : unreadCount(state, { kind: "mailbox", mailbox: folder.id }),
        active: state.nav.kind === "mailbox" && state.nav.mailbox === folder.id,
        onSelect: () => actions().selectNav({ kind: "mailbox", mailbox: folder.id }),
      })),
      {
        id: "box:snoozed",
        icon: "snooze" as const,
        label: "Snoozed",
        count: snoozedCount(),
        active: state.nav.kind === "snoozed",
        onSelect: () => actions().selectNav({ kind: "snoozed" }),
      },
      {
        id: "box:scheduled",
        icon: "schedule" as const,
        label: "Scheduled",
        count: scheduledCount(state),
        active: state.nav.kind === "scheduled",
        onSelect: () => actions().selectNav({ kind: "scheduled" }),
      },
    ],
    prefs.sidebarMailboxOrder,
    (item) => item.id,
  )
    .filter((item) => item.id === "box:sent" || sidebarRowShown(shown(item.id)))
    .map((item) => (state.spacesOpen || state.hubspotOpen || state.gohighlevelOpen ? { ...item, active: false } : item));
  /** Hide a row. The toast is the way back, plus Settings › Sidebar. */
  const hideRow = (stopId: string) => {
    const page = sidebarPage(stopId);
    if (!page || page.lock) return;
    const set = (on: boolean) => patchAppPrefs(sidebarItemPatch(getAppPrefs().sidebarItems, stopId, on));
    set(false);
    const home = navAfterHiding(resolved, stopId, defaultInboxNav(prefs.inboxSortMode));
    if (stopId === "group:spaces") actions().closeSpaces();
    if (stopId === "external:hubspot") actions().closeHubSpotEmails();
    if (stopId === "external:gohighlevel") actions().closeGoHighLevel();
    if (home) actions().selectNav(home);
    pushActionToast({
      verb: `${page.label} hidden from sidebar`,
      undoable: false,
      action: { label: "Undo", run: () => set(true) },
    });
  };
  const userLabels = sidebarVisibleLabels(state.gmailLabels, state.labelCounts);
  const collapsedLabelIds = new Set(prefs.collapsedLabelIds);
  const labelTree = orderLabelTree(buildLabelTree(userLabels), prefs.sidebarLabelOrder);
  const labelRows = flattenLabelTree(labelTree, collapsedLabelIds);
  const toggleCollapsedLabel = (id: string) => {
    const current = getAppPrefs().collapsedLabelIds;
    patchAppPrefs({
      collapsedLabelIds: current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    });
  };
  const verticalLayout = useVerticalLayout();
  const [shortNav, setShortNav] = useState(false);
  useEffect(() => {
    const slot = navRef.current?.closest<HTMLElement>('[data-slot="sidebar"]');
    if (!slot) return;
    const apply = () => {
      setShortNav(verticalLayout && slot.clientHeight < VERTICAL_LAYOUT.sidebarFadeBelow);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(slot);
    return () => observer.disconnect();
  }, [verticalLayout]);

  const startSync = (part: SyncPart) => {
    const back = accountBtnRef.current;
    setAccountMenu(null);
    if (back) restoreContextMenuFocus(back);
    void actions().checkMail(part);
  };

  const openAccountMenu = (x: number, y: number) => {
    setSideMenu(null);
    setAccountMenu({ x, y });
  };

  // Sections below the mailboxes render in the user's saved order; drag a
  // section head (or Alt+Arrow on it) to reorder. Hidden sections keep
  // their slot in the saved order (mergeSidebarOrder on commit).
  const visibleSectionIds = orderSidebarSections(prefs.sidebarSectionOrder).filter((id) =>
    id === "external" ? showExternal : shown(`group:${id}`),
  );
  const sectionClass = (id: string) => {
    const edge =
      reorder?.group === "sections"
        ? sidebarDropEdge(visibleSectionIds.indexOf(id as (typeof visibleSectionIds)[number]), visibleSectionIds.length, reorder.toIndex)
        : null;
    return [
      "sidebar-nav-well",
      reorder?.group === "sections" && reorder.id === id ? "is-reorder-source" : "",
      edge === "before" ? "is-drop-before" : "",
      edge === "after" ? "is-drop-after" : "",
    ]
      .filter(Boolean)
      .join(" ");
  };
  const sectionReorder = (id: string) => ({
    id,
    dragging: reorder?.group === "sections" && reorder.id === id,
    onPointerDown: onReorderPointerDown,
    consumeClick: () => {
      if (!suppressNavClick.current) return false;
      suppressNavClick.current = false;
      return true;
    },
  });
  const externalSection = showExternal ? (
              <section className={sectionClass("external")} data-sidebar-nav-group="external" data-reorder-group="sections" data-reorder-id="external">
                <GroupHeading
                  id="external"
                  label="External"
                  collapsed={Boolean(collapsed.external)}
                  interactive={interactive}
                  onToggle={() => toggleGroup("external")}
                  reorder={sectionReorder("external")}
                />
                {collapsed.external ? null : (
                <SidebarMenu>
                  {showHubSpotEmails ? (
                  <NavRow
                    stopId="external:hubspot"
                    group="external"
                    active={state.hubspotOpen}
                    icon="allMail"
                    label="HubSpot"
                    count={0}
                    interactive={interactive}
                    onClick={() => actions().openHubSpotEmails()}
                    mark={<img className="sidebar-hubspot-mark" src={hubspotIcon} alt="" aria-hidden />}
                  />
                  ) : null}
                  {showGoHighLevel ? (
                  <NavRow
                    stopId="external:gohighlevel"
                    group="external"
                    active={state.gohighlevelOpen}
                    icon="allMail"
                    label="GoHighLevel"
                    count={0}
                    interactive={interactive}
                    onClick={() => actions().openGoHighLevel()}
                    mark={<img className="sidebar-hubspot-mark" src={gohighlevelIcon} alt="" aria-hidden />}
                  />
                  ) : null}
                </SidebarMenu>
                )}
              </section>
              ) : null;
  const spacesSection = shown("group:spaces") ? (
              <section className={sectionClass("spaces")} data-sidebar-nav-group="spaces" data-reorder-group="sections" data-reorder-id="spaces">
                <GroupHeading
                  id="spaces"
                  label="Spaces"
                  collapsed={Boolean(collapsed.spaces)}
                  interactive={interactive}
                  onToggle={() => toggleGroup("spaces")}
                  reorder={sectionReorder("spaces")}
                  action={{ label: "New Space", onClick: addSpace }}
                />
                {collapsed.spaces ? null : spaces.length > 0 ? (
                  <SidebarMenu>
                    {spaces.map((space, index) => (
                      <NavRow
                        key={space.id}
                        stopId={`space:${space.id}`}
                        group="spaces"
                        active={state.spacesOpen && selectedSpaceId === space.id}
                        icon="spaces"
                        label={space.name}
                        count={spaceUnread.get(space.id) ?? 0}
                        interactive={interactive}
                        onClick={() => {
                          spacesActions.select(space.id);
                          actions().openSpaces();
                        }}
                        mark={
                          <span className="sidebar-space-mark">
                            <SpaceThumbView space={space} thumb={space.thumb} />
                          </span>
                        }
                        reorder={{
                          id: space.id,
                          group: "spaces",
                          dragging: reorder?.group === "spaces" && reorder.id === space.id,
                          dropEdge: reorder?.group === "spaces" ? sidebarDropEdge(index, spaces.length, reorder.toIndex) : null,
                          onPointerDown: onReorderPointerDown,
                          consumeClick: () => {
                            if (!suppressNavClick.current) return false;
                            suppressNavClick.current = false;
                            return true;
                          },
                        }}
                      />
                    ))}
                  </SidebarMenu>
                ) : (
                  <EmptyState className="sidebar-section-empty" title="No spaces" />
                )}
              </section>
              ) : null;
  const labelsSection = shown("group:labels") ? (
              <section
                className={
                  reorder?.group === "labels" && reorder.labelDrop?.kind === "root"
                    ? `${sectionClass("labels")} is-drop-root`
                    : sectionClass("labels")
                }
                data-sidebar-nav-group="labels"
                data-reorder-group="sections"
                data-reorder-id="labels"
              >
                <GroupHeading
                  id="labels"
                  label="Labels"
                  collapsed={Boolean(collapsed.labels)}
                  interactive={interactive}
                  onToggle={() => toggleGroup("labels")}
                  reorder={sectionReorder("labels")}
                  action={{ label: "New label", onClick: addLabel }}
                  dropRoot={reorder?.group === "labels" && reorder.labelDrop?.kind === "root"}
                />
                {collapsed.labels ? null : labelRows.length > 0 ? (
                  <SidebarMenu>
                    {labelRows.map((row) => {
                      const label = row.label;
                      const drop = reorder?.group === "labels" ? reorder.labelDrop : null;
                      const nestDrop = drop?.kind === "nest" && drop.targetId === label.id;
                      const dropEdge =
                        drop?.kind === "sibling" && drop.targetId === label.id ? drop.edge : null;
                      return (
                      <NavRow
                        key={label.id}
                        stopId={`label:${label.id}`}
                        group="labels"
                        active={!state.spacesOpen && !state.hubspotOpen && !state.gohighlevelOpen && state.nav.kind === "label" && state.nav.id === label.id}
                        icon="tag"
                        label={labelLeaf(label.name)}
                        title={labelDisplayPath(label.name)}
                        count={unreadCount(state, { kind: "label", id: label.id })}
                        interactive={interactive}
                        onClick={() => actions().selectNav({ kind: "label", id: label.id })}
                        mark={<LabelTagIcon label={label} size={14} />}
                        tree={{
                          depth: row.depth,
                          hasChildren: row.hasChildren,
                          collapsed: collapsedLabelIds.has(label.id),
                          onToggle: () => toggleCollapsedLabel(label.id),
                        }}
                        rename={
                          renamingLabel?.id === label.id
                            ? {
                                onCommit: (next) => {
                                  const id = label.id;
                                  setRenamingLabel(null);
                                  const publish = () => {
                                    if (!id.startsWith("local-")) return;
                                    void actions().syncUserLabel(id).catch(() => {});
                                  };
                                  const nextName = renamedLabelPath(label.name, next);
                                  if (nextName === label.name) {
                                    publish();
                                    return;
                                  }
                                  void applyNestedLabelName(id, nextName, state.gmailLabels, labelNestApi())
                                    .then(publish)
                                    .catch((error: unknown) => {
                                      pushActionToast({
                                        verb: error instanceof Error ? error.message : "Couldn’t rename the label",
                                        undoable: false,
                                        tone: "error",
                                      });
                                    });
                                },
                                onCancel: () => {
                                  const fresh = renamingLabel.fresh;
                                  setRenamingLabel(null);
                                  if (!fresh) return;
                                  void actions()
                                    .deleteUserLabel(label.id)
                                    .catch((error: unknown) => {
                                      pushActionToast({
                                        verb: error instanceof Error ? error.message : "Couldn’t remove the label",
                                        undoable: false,
                                        tone: "error",
                                      });
                                    });
                                },
                              }
                            : null
                        }
                        reorder={{
                          id: label.id,
                          group: "labels",
                          dragging: reorder?.group === "labels" && reorder.id === label.id,
                          dropEdge,
                          nestDrop,
                          onPointerDown: onReorderPointerDown,
                          consumeClick: () => {
                            if (!suppressNavClick.current) return false;
                            suppressNavClick.current = false;
                            return true;
                          },
                        }}
                      />
                      );
                    })}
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
                        onClick={addLabel}
                      />
                    }
                  />
                )}
              </section>
              ) : null;
  const sectionNodes: Record<string, ReactNode> = {
    external: externalSection,
    spaces: spacesSection,
    labels: labelsSection,
  };

  return (
    <>
    <SidebarRoot collapsible="offcanvas" className={shortNav ? "is-short-nav" : undefined}>
      <div
        ref={navRef}
        className={reorder ? "sidebar-nav-shell is-reordering" : "sidebar-nav-shell"}
        onKeyDown={onNavKeyDown}
        onFocus={onNavFocus}
        onBlur={onNavBlur}
        onContextMenu={(event) => {
          const target = event.target instanceof Element ? event.target : null;
          if (!target || !navRef.current?.contains(target)) return;
          const stop = target.closest<HTMLElement>("[data-sidebar-stop]");
          event.preventDefault();
          if (stop && stop.dataset.sidebarKind !== "account") {
            setAccountMenu(null);
            openSideMenu(stop, event.clientX, event.clientY);
            return;
          }
          openAccountMenu(event.clientX, event.clientY);
        }}
      >
        <SidebarContent>
          <SidebarGroup className="sidebar-nav-group">
            <SidebarGroupContent className="sidebar-nav-groups">
              <section className="sidebar-nav-well" data-sidebar-nav-group="root">
                <SidebarMenu>
                  {mailboxItems.map((item, index) => (
                    <NavRow
                      key={item.id}
                      stopId={item.id}
                      group=""
                      active={item.active}
                      icon={item.icon}
                      label={item.label}
                      count={item.count}
                      interactive={interactive}
                      onClick={item.onSelect}
                      reorder={{
                        id: item.id,
                        group: "root",
                        dragging: reorder?.group === "root" && reorder.id === item.id,
                        dropEdge: reorder?.group === "root" ? sidebarDropEdge(index, mailboxItems.length, reorder.toIndex) : null,
                        onPointerDown: onReorderPointerDown,
                        consumeClick: () => {
                          if (!suppressNavClick.current) return false;
                          suppressNavClick.current = false;
                          return true;
                        },
                      }}
                    />
                  ))}
                </SidebarMenu>
              </section>
              {visibleSectionIds.map((id) => sectionNodes[id])}
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter className="sidebar-dock-wrap p-0">
          {typed ? (
            <div className="sidebar-typeahead" aria-live="polite" aria-label="Mailbox typeahead">
              <span className="sidebar-typeahead-text">{typed.toUpperCase()}</span>
            </div>
          ) : null}
          <SidebarIndexSlot activity={indexActivity} settled={indexSettled} connected={indexConnected} />
          {state.listFill ? (
            <SidebarSync fill={state.listFill} />
          ) : null}
          {state.sendQueue.queued + state.sendQueue.sending + state.sendQueue.failed > 0 ? (
            <SidebarSendQueue
              queued={state.sendQueue.queued}
              sending={state.sendQueue.sending}
              failed={state.sendQueue.failed}
              undoIDs={state.undoSendIDs}
              undoUntil={state.queuedSendUntil}
              visible={interactive}
            />
          ) : null}
          <SidebarUpdateCard />
          <button
            ref={accountBtnRef}
            className={
              state.settingsOpen || accountMenu
                ? "sidebar-account-header sidebar-account-btn is-on"
                : "sidebar-account-header sidebar-account-btn"
            }
            type="button"
            aria-expanded={accountMenu ? true : false}
            aria-label={headerName}
            title={accountMenu ? undefined : headerName}
            data-sidebar-account=""
            data-sidebar-stop="account"
            data-sidebar-kind="account"
            data-sidebar-label={headerName}
            tabIndex={interactive ? 0 : -1}
            onClick={() => {
              setAccountMenu(null);
              actions().openSettings();
            }}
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
            {desktopAPI()?.devBuild ? (
              <span className="sidebar-dev-chip" title="Development build">
                DEV
              </span>
            ) : null}
          </button>
          {accountMenu ? (
            <ContextMenu
              x={accountMenu.x}
              y={accountMenu.y}
              placement="point"
              returnTo={accountBtnRef.current}
              onClose={() => setAccountMenu(null)}
            >
              <div className="menu-kicker">Sync options</div>
              {showSyncOptions ? (
                <>
                  <MenuItem icon={<Icon name="mailOpen" size={14} />} onClick={() => startSync("mail")}>
                    Mail
                  </MenuItem>
                  <MenuItem icon={<Icon name="tag" size={14} />} onClick={() => startSync("labels")}>
                    Labels
                  </MenuItem>
                  <MenuItem icon={<Icon name="drafts" size={14} />} onClick={() => startSync("drafts")}>
                    Drafts
                  </MenuItem>
                  <MenuItem icon={<Icon name="unread" size={14} />} onClick={() => startSync("counts")}>
                    Unread counts
                  </MenuItem>
                  <MenuDivider />
                  <MenuItem icon={<RefreshCw size={14} strokeWidth={1.75} />} onClick={() => startSync("all")}>
                    Everything
                  </MenuItem>
                </>
              ) : (
                <MenuItem icon={<RefreshCw size={14} strokeWidth={1.75} />} disabled title={syncTitle}>
                  {state.syncLabel ? state.syncLabel.replace(/…$/, "") : "Sync"}
                </MenuItem>
              )}
            </ContextMenu>
          ) : null}
        </SidebarFooter>
      </div>
      {isMobile || !open ? null : <PanelResizeHandle panel="sidebar" edge="end" />}
    </SidebarRoot>
    {state.sendQueue.queued > 0 ? (
      <SidebarSendQueue
        queued={state.sendQueue.queued}
        sending={0}
        failed={0}
        undoIDs={state.undoSendIDs}
        undoUntil={state.queuedSendUntil}
        floating
        visible={isMobile ? !openMobile : !interactive}
      />
    ) : null}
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
        {sideMenu.nav ? (
          <>
            <MenuItem
              icon={<Icon name="mailOpen" size={14} />}
              onClick={() => {
                const nav = sideMenu.nav;
                setSideMenu(null);
                if (!nav) return;
                bulkMarkRead(unreadConversationIds(nav));
                for (const sweep of markReadSweeps(
                  nav,
                  resolveTodoLabelId(state.gmailLabels),
                  foldedInboxTabs(prefs),
                  state.gmailLabels,
                )) {
                  void desktopAPI()?.markQueryRead?.(sweep.query, sweep.labelIds);
                }
              }}
            >
              Mark all as read
            </MenuItem>
            <AutoReadItems
              nav={sideMenu.nav}
              status={autoRead}
              labelName={sidebarLabelName(sideMenu.nav, state.gmailLabels)}
              onToggle={toggleAutoRead}
            />
            {hideableStop(sideMenu.returnTo) ? (
              <>
                <MenuDivider />
                <MenuItem
                  icon={<EyeOff size={14} strokeWidth={1.75} aria-hidden />}
                  onClick={() => {
                    const stop = sideMenu.returnTo.dataset.sidebarStop ?? "";
                    setSideMenu(null);
                    hideRow(stop);
                  }}
                >
                  Hide from sidebar
                </MenuItem>
              </>
            ) : null}
            {sideMenu.nav.kind === "label" ? (
              <>
                <MenuDivider />
                <MenuItem
                  icon={<Pencil size={14} strokeWidth={1.75} aria-hidden />}
                  onClick={() => {
                    const id = sideMenu.nav?.kind === "label" ? sideMenu.nav.id : "";
                    setSideMenu(null);
                    if (!id) return;
                    actions().selectNav({ kind: "label", id });
                    setRenamingLabel({ id, fresh: false });
                  }}
                >
                  Rename
                </MenuItem>
                <MenuItem
                  icon={<Icon name="tag" size={14} />}
                  onClick={() => {
                    const id = sideMenu.nav?.kind === "label" ? sideMenu.nav.id : "";
                    const label = state.gmailLabels.find((item) => item.id === id) ?? null;
                    setSideMenu(null);
                    if (label) setColorLabel(label);
                  }}
                >
                  Label color…
                </MenuItem>
                <MenuItem
                  icon={<Icon name="tag" size={14} />}
                  onClick={() => {
                    const id = sideMenu.nav?.kind === "label" ? sideMenu.nav.id : "";
                    const label = state.gmailLabels.find((item) => item.id === id) ?? null;
                    setSideMenu(null);
                    if (label) setShortcutLabel(label);
                  }}
                >
                  Set shortcut…
                </MenuItem>
                {sideMenu.nav.kind === "label" && state.labelHotkeys[sideMenu.nav.id] ? (
                  <MenuItem
                    icon={<Icon name="tag" size={14} />}
                    onClick={() => {
                      const id = sideMenu.nav?.kind === "label" ? sideMenu.nav.id : "";
                      setSideMenu(null);
                      if (id) actions().clearLabelHotkey(id);
                    }}
                  >
                    Clear shortcut
                  </MenuItem>
                ) : null}
                <MenuItem
                  danger
                  icon={<Icon name="trash" size={14} />}
                  onClick={() => {
                    const id = sideMenu.nav?.kind === "label" ? sideMenu.nav.id : "";
                    const label = state.gmailLabels.find((item) => item.id === id) ?? null;
                    setSideMenu(null);
                    if (label) setPendingLabelDelete(label);
                  }}
                >
                  Delete label
                </MenuItem>
              </>
            ) : null}
          </>
        ) : sideMenu.kind === "item" ? (
          <MenuItem
            icon={<EyeOff size={14} strokeWidth={1.75} aria-hidden />}
            onClick={() => {
              const stop = sideMenu.returnTo.dataset.sidebarStop ?? "";
              setSideMenu(null);
              hideRow(stop);
            }}
          >
            Hide from sidebar
          </MenuItem>
        ) : sideMenu.groupId ? (
          <>
            <MenuItem
              onClick={() => {
                const group = sideMenu.groupId;
                setSideMenu(null);
                if (group) toggleGroup(group);
              }}
            >
              {collapsed[sideMenu.groupId] ? "Expand section" : "Collapse section"}
            </MenuItem>
            {(DEFAULT_SIDEBAR_SECTIONS as readonly string[]).includes(sideMenu.groupId) ? (
              <>
                <MenuItem
                  disabled={visibleSectionIds.indexOf(sideMenu.groupId as (typeof visibleSectionIds)[number]) <= 0}
                  onClick={() => {
                    const group = sideMenu.groupId;
                    setSideMenu(null);
                    if (group) moveSection(group, -1);
                  }}
                >
                  Move section up
                </MenuItem>
                <MenuItem
                  disabled={
                    visibleSectionIds.indexOf(sideMenu.groupId as (typeof visibleSectionIds)[number]) >=
                    visibleSectionIds.length - 1
                  }
                  onClick={() => {
                    const group = sideMenu.groupId;
                    setSideMenu(null);
                    if (group) moveSection(group, 1);
                  }}
                >
                  Move section down
                </MenuItem>
              </>
            ) : null}
            {sideMenu.groupId === "labels" || sideMenu.groupId === "spaces" ? (
              <>
                <MenuDivider />
                <MenuItem
                  icon={<EyeOff size={14} strokeWidth={1.75} aria-hidden />}
                  onClick={() => {
                    const group = sideMenu.groupId;
                    setSideMenu(null);
                    if (group) hideRow(`group:${group}`);
                  }}
                >
                  Hide from sidebar
                </MenuItem>
              </>
            ) : null}
          </>
        ) : null}
      </ContextMenu>
    ) : null}
    {pendingLabelDelete
      ? createPortal(
          <LabelDeleteDialog
            window
            label={pendingLabelDelete}
            onCancel={() => setPendingLabelDelete(null)}
            onConfirm={() => {
              const label = pendingLabelDelete;
              setPendingLabelDelete(null);
              void actions()
                .deleteUserLabel(label.id)
                .catch((error: unknown) => {
                  pushActionToast({
                    verb: error instanceof Error ? error.message : "Couldn’t delete the label",
                    undoable: false,
                    tone: "error",
                  });
                });
            }}
          />,
          document.body,
        )
      : null}
    {colorLabel ? (
      <LabelColorPicker
        selected={colorLabel.color}
        anchorId={colorLabel.id}
        onPick={(color) => {
          const id = colorLabel.id;
          setColorLabel(null);
          void actions().setUserLabelColor(id, color ?? null);
        }}
        onClose={() => setColorLabel(null)}
      />
    ) : null}
    {shortcutLabel ? <LabelShortcutDialog label={shortcutLabel} onClose={() => setShortcutLabel(null)} /> : null}
    </>
  );
});

function nextLabelName(labels: { name: string }[]): string {
  const taken = new Set(labels.map((label) => label.name.toLowerCase()));
  const base = "New label";
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100; n += 1) {
    const name = `${base} ${n}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
  return `${base} ${labels.length + 1}`;
}

function sidebarLabelName(nav: Nav, labels: { id: string; name: string }[]): string | undefined {
  if (nav.kind !== "label") return undefined;
  const name = labels.find((label) => label.id === nav.id)?.name;
  return name ? labelDisplayPath(name) : undefined;
}

function AutoReadItems({
  nav,
  status,
  labelName,
  onToggle,
}: {
  nav: Nav;
  status: AutoReadStatus;
  labelName?: string;
  onToggle: (target: AutoReadTarget, on: boolean, name: string) => void;
}) {
  const menu = autoReadMenu(nav, labelName);
  if (!menu) return null;
  if (menu.kind === "categories") {
    return (
      <MenuSubmenu label="Mark new mail read" icon={<Icon name="mailOpen" size={14} />}>
        {UNREAD_AUTO_READ.map((tab) => {
          const on = status.categories.includes(tab.id);
          return (
            <MenuItem key={tab.id} checked={on} onClick={() => onToggle({ kind: "category", category: tab.id }, !on, tab.label)}>
              {tab.label}
            </MenuItem>
          );
        })}
      </MenuSubmenu>
    );
  }
  const on = autoReadOn(status, menu.target);
  return (
    <MenuItem icon={<Icon name="mailOpen" size={14} />} checked={on} onClick={() => onToggle(menu.target, !on, menu.toast)}>
      Mark new mail read
    </MenuItem>
  );
}

function GroupHeading({
  id,
  label,
  collapsed,
  interactive,
  onToggle,
  action,
  dropRoot = false,
  reorder,
}: {
  id: string;
  label: string;
  collapsed: boolean;
  interactive: boolean;
  onToggle: () => void;
  action?: { label: string; onClick: () => void };
  dropRoot?: boolean;
  /** Drag the head to reorder whole sections; Alt+Arrow does the same from the keyboard. */
  reorder?: {
    id: string;
    dragging: boolean;
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>, id: string, group: ReorderGroup) => void;
    consumeClick: () => boolean;
  };
}) {
  const toggle = (
    <button
      type="button"
      className="sidebar-group-toggle"
      data-sidebar-stop={`header:${id}`}
      data-sidebar-kind="header"
      data-sidebar-group={id}
      data-sidebar-label={label}
      aria-expanded={!collapsed}
      aria-keyshortcuts={reorder ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
      title={reorder ? "Drag to reorder section" : undefined}
      tabIndex={interactive ? 0 : -1}
      onPointerDown={reorder ? (event) => reorder.onPointerDown(event, reorder.id, "sections") : undefined}
      onClick={() => {
        if (reorder?.consumeClick()) return;
        onToggle();
      }}
    >
      <span className="sidebar-group-chevron" aria-hidden>
        <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={10} />
      </span>
      {label}
    </button>
  );
  if (!action) return toggle;
  return (
    <div className={dropRoot ? "sidebar-group-head is-drop-root" : "sidebar-group-head"}>
      {toggle}
      <button
        type="button"
        className="sidebar-group-add"
        aria-label={action.label}
        title={action.label}
        tabIndex={interactive ? 0 : -1}
        onClick={action.onClick}
      >
        <Plus size={12} strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  );
}

function LabelRenameField({
  name,
  onCommit,
  onCancel,
}: {
  name: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const done = useRef(false);
  const ref = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    field.select();
  }, []);

  const commit = () => {
    if (done.current) return;
    done.current = true;
    const next = draft.trim();
    if (!next) onCancel();
    else onCommit(next);
  };

  return (
    <input
      ref={ref}
      className="sidebar-nav-label sidebar-nav-rename"
      value={draft}
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      aria-label="Label name"
      onChange={(event) => setDraft(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onBlur={commit}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          if (done.current) return;
          done.current = true;
          onCancel();
        }
      }}
    />
  );
}

function NavRow({
  stopId,
  group,
  active,
  icon,
  label,
  title,
  count,
  countKind = "number",
  interactive,
  onClick,
  mark,
  trail,
  rename,
  reorder,
  tree,
}: {
  stopId: string;
  group: string;
  active: boolean;
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  title?: string;
  count: number;
  countKind?: "number" | "quiet";
  interactive: boolean;
  onClick: () => void;
  mark?: ReactNode;
  /** Shown in the count slot when there is no count. */
  trail?: ReactNode;
  rename?: { onCommit: (name: string) => void; onCancel: () => void } | null;
  reorder?: {
    id: string;
    group: ReorderGroup;
    dragging: boolean;
    dropEdge: "before" | "after" | null;
    nestDrop?: boolean;
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>, id: string, group: ReorderGroup) => void;
    consumeClick: () => boolean;
  };
  tree?: {
    depth: number;
    hasChildren: boolean;
    collapsed: boolean;
    onToggle: () => void;
  };
}) {
  const itemClass = [
    "sidebar-nav-item",
    tree ? "is-label-tree" : "",
    reorder?.dragging ? "is-reorder-source" : "",
    reorder?.dropEdge === "before" ? "is-drop-before" : "",
    reorder?.dropEdge === "after" ? "is-drop-after" : "",
    reorder?.nestDrop ? "is-drop-nest" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <SidebarMenuItem
      className={itemClass}
      data-reorder-group={reorder?.group}
      data-reorder-id={reorder?.id}
      style={tree ? ({ ["--label-depth" as string]: String(tree.depth) } as CSSProperties) : undefined}
    >
      <SidebarMenuButton
        render={rename ? <div /> : undefined}
        className="sidebar-nav-btn grid grid-cols-[1rem_minmax(0,1fr)_minmax(3ch,auto)] gap-x-2 overflow-visible px-2 py-0"
        isActive={active || Boolean(rename)}
        draggable={false}
        title={title}
        onClick={() => {
          if (rename) return;
          if (reorder?.consumeClick()) return;
          onClick();
        }}
        onPointerDown={
          rename || !reorder ? undefined : (event) => reorder.onPointerDown(event, reorder.id, reorder.group)
        }
        type="button"
        data-sidebar-nav-item=""
        data-sidebar-stop={stopId}
        data-sidebar-kind="item"
        data-sidebar-group={group}
        data-sidebar-label={label}
        tabIndex={rename ? -1 : interactive ? 0 : -1}
      >
        {tree ? (
          <span
            className={tree.hasChildren ? "sidebar-label-chevron" : "sidebar-label-chevron is-leaf"}
            aria-hidden={!tree.hasChildren}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              if (tree.hasChildren) tree.onToggle();
            }}
          >
            {tree.hasChildren ? <Icon name={tree.collapsed ? "chevronRight" : "chevronDown"} size={10} /> : null}
          </span>
        ) : null}
        {mark ?? <Icon name={icon} />}
        {rename ? (
          <LabelRenameField name={label} onCommit={rename.onCommit} onCancel={rename.onCancel} />
        ) : (
          <span className="sidebar-nav-label">{label}</span>
        )}
        <span className={countKind === "quiet" ? "sidebar-nav-count is-quiet" : "sidebar-nav-count"}>
          {trail ?? (count > 0 ? (countKind === "quiet" ? "new" : count) : "")}
        </span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
