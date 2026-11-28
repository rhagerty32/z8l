import { memo } from "react";
import { toggleInspector, toggleSidebar, useAppPrefs } from "../appPrefs";
import { Icon } from "../icons";
import { formatShortcutLabel, getBinding } from "../shortcuts";
import { actions, unreadCount, useAppPick, useListInputsVersion, waitingCount, type AppState } from "../store";
import { isMultiLayout } from "../threadLayout";
import { findPreview, findPreviewFocusKey } from "../uiPreview";
import { ThreadFindBar } from "./ThreadFindBar";
import { TrafficLights } from "./TrafficLights";
import {
  closeWorkspaceFind,
  setWorkspaceFindQuery,
  stepWorkspaceFind,
  useWorkspaceFind,
} from "../workspaceFind";

const SHELL_KEYS = ["nav", "threadLayout", "syncLabel", "authError", "conversations", "messages", "account", "google"] as const;
type ShellState = Pick<AppState, (typeof SHELL_KEYS)[number]>;

export const ShellChrome = memo(function ShellChrome() {
  const state = useAppPick(SHELL_KEYS);
  useListInputsVersion();
  const prefs = useAppPrefs();
  const sidebarShortcut = formatShortcutLabel(getBinding("toggleSidebar"));
  const inspectorShortcut = formatShortcutLabel(getBinding("toggleInspector"));
  const find = useWorkspaceFind();
  const findFocusKey = findPreviewFocusKey(findPreview());

  return (
    <div className="shell-chrome">
      <div className="shell-chrome-start">
        <TrafficLights dragLeft="0px" />
        <button
          className={prefs.sidebarOpen ? "icon-btn inspector-toggle is-on" : "icon-btn inspector-toggle"}
          type="button"
          title={
            prefs.sidebarOpen
              ? `Hide sidebar${sidebarShortcut ? ` (${sidebarShortcut})` : ""}`
              : `Show sidebar${sidebarShortcut ? ` (${sidebarShortcut})` : ""}`
          }
          aria-label={prefs.sidebarOpen ? "Hide sidebar" : "Show sidebar"}
          aria-pressed={prefs.sidebarOpen}
          onClick={() => toggleSidebar()}
        >
          <Icon name="sidebar" />
        </button>
        <InboxPulse state={state} />
      </div>
      <div className="shell-chrome-end">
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
        {isMultiLayout(state.threadLayout) ? (
          <button
            className="icon-btn"
            type="button"
            title="Unsplit"
            aria-label="Unsplit"
            onClick={() => actions().unsplit()}
          >
            <Icon name="unsplit" />
          </button>
        ) : null}
        <button
          className={prefs.inspectorOpen ? "icon-btn inspector-toggle is-on" : "icon-btn inspector-toggle"}
          type="button"
          title={
            prefs.inspectorOpen
              ? `Hide inspector${inspectorShortcut ? ` (${inspectorShortcut})` : ""}`
              : `Show inspector${inspectorShortcut ? ` (${inspectorShortcut})` : ""}`
          }
          aria-label={prefs.inspectorOpen ? "Hide inspector" : "Show inspector"}
          aria-pressed={prefs.inspectorOpen}
          onClick={() => toggleInspector()}
        >
          <Icon name="inspector" />
        </button>
      </div>
    </div>
  );
});

function InboxPulse({ state }: { state: ShellState }) {
  const prefs = useAppPrefs();
  const unread = unreadCount(state, { kind: "unread" });
  const waiting = waitingCount(state);
  const showWaiting = prefs.waitingEnabled;
  const caughtUp = unread === 0 && (!showWaiting || waiting === 0);
  const unreadOn = state.nav.kind === "unread";
  const waitingOn = state.nav.kind === "waiting";

  if (caughtUp) {
    const pulse = state.syncLabel
      ? "Syncing…"
      : state.authError
        ? "Sync paused"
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
        onClick={() => actions().selectNav({ kind: "unread" })}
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
            onClick={() => actions().selectNav({ kind: "waiting" })}
          >
            <span className="sidebar-pulse-num">{waiting}</span>
            <span className="sidebar-pulse-word"> waiting</span>
          </button>
        </>
      ) : null}
    </div>
  );
}
