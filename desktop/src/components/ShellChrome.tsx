import { memo, useSyncExternalStore } from "react";
import { toggleInspector, toggleSidebar, useAppPrefs } from "../appPrefs";
import { Icon } from "../icons";
import { toggleFilterNav } from "../inboxSort";
import { foldedInboxTabs } from "../hiddenNotice";
import { pulseStops, pulseUnreadCount } from "../pulseUnread";
import { remoteInboxUnread, remoteUnreadForNav } from "../sidebarCounts";
import { sidebarItemOn } from "../sidebarOrder";
import { getSidebarSections, subscribeSidebarSections } from "../sidebarSections";
import { liveSpaces } from "../spaces/spaceCloud";
import { matchSpace } from "../spaces/spaceMatch";
import { spaceSource, useSpaces } from "../spaces/spacesStore";
import { actions, unreadIdsByNav, useAppPick, useDeferredAppPick, useListInputsVersion, waitingCount, type AppState } from "../store";
import { sidebarUserLabels } from "../todo";
import { isMultiLayout } from "../threadLayout";
import { findPreview, findPreviewFocusKey } from "../uiPreview";
import { ThreadFindBar } from "./ThreadFindBar";
import { TrafficLights } from "./TrafficLights";
import { PushHealthIndicator } from "./PushHealthIndicator";
import {
  closeWorkspaceFind,
  setWorkspaceFindQuery,
  stepWorkspaceFind,
  useWorkspaceFind,
} from "../workspaceFind";

const PULSE_KEYS = ["nav", "syncLabel", "authError", "conversations", "messages", "account", "google", "gmailLabels", "labelCounts"] as const;
type PulseState = Pick<AppState, (typeof PULSE_KEYS)[number]>;

export const ShellChrome = memo(function ShellChrome({ bare = false }: { bare?: boolean }) {
  const threadLayout = useAppPick(["threadLayout"]).threadLayout;
  const prefs = useAppPrefs();
  const find = useWorkspaceFind();
  const findFocusKey = findPreviewFocusKey(findPreview());

  return (
    <div className="shell-chrome">
      <div className="shell-chrome-start">
        <TrafficLights force={bare} dragLeft="0px" />
        {bare ? null : (
          <button
            className={prefs.sidebarOpen ? "icon-btn inspector-toggle is-on" : "icon-btn inspector-toggle"}
            type="button"
            title={
              prefs.sidebarOpen
                ? "Hide sidebar"
                : "Show sidebar"
            }
            aria-label={prefs.sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            aria-pressed={prefs.sidebarOpen}
            onClick={() => toggleSidebar()}
          >
            <Icon name="sidebar" />
          </button>
        )}
        {bare ? null : <InboxPulse />}
        {bare ? null : <PushHealthIndicator />}
        {bare ? null : <div id="shell-select-actions" className="shell-select-slot" />}
      </div>
      <div className="shell-chrome-end" id={bare ? "shell-pop-actions" : undefined}>
        {find.open ? (
          <div className="shell-chrome-find">
            <ThreadFindBar
              compact
              query={find.query}
              currentIndex={find.index}
              total={find.hits.length}
              focusNonce={find.focusNonce}
              initialKey={findFocusKey}
              onQuery={setWorkspaceFindQuery}
              onNext={() => stepWorkspaceFind(1, find.hits.length)}
              onPrevious={() => stepWorkspaceFind(-1, find.hits.length)}
              onClose={closeWorkspaceFind}
            />
          </div>
        ) : null}
        {bare || !isMultiLayout(threadLayout) ? null : (
          <button
            className="icon-btn"
            type="button"
            title="Unsplit"
            aria-label="Unsplit"
            onClick={() => actions().unsplit()}
          >
            <Icon name="unsplit" />
          </button>
        )}
        {bare ? null : <div id="shell-thread-actions" className="shell-thread-actions" />}
        {bare ? null : (
          <button
            className={prefs.inspectorOpen ? "icon-btn inspector-toggle is-on" : "icon-btn inspector-toggle"}
            type="button"
            title={
              prefs.inspectorOpen
                ? "Hide inspector"
                : "Show inspector"
            }
            aria-label={prefs.inspectorOpen ? "Hide inspector" : "Show inspector"}
            aria-pressed={prefs.inspectorOpen}
            onClick={() => toggleInspector()}
          >
            <Icon name="inspector" />
          </button>
        )}
      </div>
    </div>
  );
});

function InboxPulse() {
  const state: PulseState = useDeferredAppPick(PULSE_KEYS);
  useListInputsVersion();
  const prefs = useAppPrefs();
  const sections = useSyncExternalStore(subscribeSidebarSections, getSidebarSections, getSidebarSections);
  const liveSpaceList = useSpaces((spaces) => spaces.spaces);
  const labels = sidebarUserLabels(state.gmailLabels);
  const stops = pulseStops({
    sidebarItems: prefs.sidebarItems,
    legacySentMailbox: prefs.legacySentMailbox,
    labelsOpen: !sections.labelsCollapsed,
    labelIds: labels.map((label) => label.id),
  });
  const unreadByStop = unreadIdsByNav(state, stops.map((stop) => stop.nav));
  const sources = stops.map((stop, index) => ({
    localIds: unreadByStop[index] ?? [],
    remoteUnread: stop.overlaps
      ? null
      : stop.id === "view:primary"
        ? remoteInboxUnread(state.labelCounts, foldedInboxTabs(prefs))
        : remoteUnreadForNav(state.labelCounts, stop.nav),
    overlaps: stop.overlaps,
  }));
  const spacesShowing = sidebarItemOn(prefs.sidebarItems, "group:spaces") && !sections.spacesCollapsed;
  if (spacesShowing && state.conversations.some((conversation) => conversation.unread)) {
    const source = spaceSource();
    const ids: string[] = [];
    for (const space of liveSpaces(liveSpaceList)) {
      for (const thread of matchSpace(space, source).threads) {
        if (thread.unread && !thread.forwardParentID) ids.push(thread.id);
      }
    }
    sources.push({ localIds: ids, remoteUnread: null, overlaps: true });
  }
  const unread = pulseUnreadCount(sources);
  const waiting = waitingCount(state);
  const showWaiting = prefs.waitingEnabled;
  const caughtUp = unread === 0 && (!showWaiting || waiting === 0);
  const unreadOn = state.nav.kind === "unread";
  const waitingOn = state.nav.kind === "waiting";

  if (caughtUp) {
    const pulse = state.syncLabel
      ? "Syncing…"
      : state.authError
        ? state.conversations.length === 0
          ? "Sync failed"
          : "Sync paused"
        : "All caught up";
    return (
      <div className="sidebar-pulse" role="status">
        <span className="sidebar-pulse-caught">{pulse}</span>
      </div>
    );
  }

  return (
    <div className="sidebar-pulse" role="group" aria-label="Inbox pulse">
      <button
        className={unreadOn ? "sidebar-pulse-part is-on" : "sidebar-pulse-part"}
        type="button"
        aria-pressed={unreadOn}
        aria-label={`${unread} unread`}
        title="Unread"
        onClick={() => actions().selectNav(toggleFilterNav(state.nav, { kind: "unread" }, prefs.inboxSortMode))}
      >
        <span className="sidebar-pulse-num">{unread}</span>
        <span className="sidebar-pulse-word"> unread</span>
      </button>
      {showWaiting ? (
        <>
          <span className="sidebar-pulse-sep" aria-hidden>
            ·
          </span>
          <button
            className={waitingOn ? "sidebar-pulse-part is-on" : "sidebar-pulse-part"}
            type="button"
            aria-pressed={waitingOn}
            aria-label={`${waiting} waiting`}
            title="Waiting on a reply"
            onClick={() => actions().selectNav(toggleFilterNav(state.nav, { kind: "waiting" }, prefs.inboxSortMode))}
          >
            <span className="sidebar-pulse-num">{waiting}</span>
            <span className="sidebar-pulse-word"> waiting</span>
          </button>
        </>
      ) : null}
    </div>
  );
}
