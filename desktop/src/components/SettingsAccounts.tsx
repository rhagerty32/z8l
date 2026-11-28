import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { CircleUser } from "lucide-react";
import { stepPersonItem } from "../personPopoverNav";
import { desktopAPI, type GmailPushStatus } from "../desktopApi";
import { actions, type AppState } from "../store";
import { EmptyState } from "./EmptyState";

type AccountAction = "connect" | "cancel" | "disconnect" | "resync";

function visibleActions(state: AppState): AccountAction[] {
  if (state.uiPreview) return [];
  if (state.signingIn && !state.google) return ["cancel"];
  if (state.google) {
    const ids: AccountAction[] = ["disconnect"];
    if (state.dataMode !== "dummy") ids.push("resync");
    return ids;
  }
  return ["connect"];
}

function pushLine(status: GmailPushStatus | null): string | null {
  if (!status) return null;
  switch (status.state) {
    case "active":
      return "Live updates: Gmail push is on. A slow check every 2 minutes backs it up.";
    case "starting":
      return "Live updates: starting Gmail push…";
    case "needs-consent":
      return "Live updates: checking every minute. Disconnect and connect Google once to turn on Gmail push.";
    case "error":
      return `Live updates: checking every minute. ${status.detail ?? "Gmail push has a problem."}`;
    default:
      return "Live updates: checking every minute. Set GMAIL_PUSH_TOPIC and GMAIL_PUSH_SUBSCRIPTION in desktop/.env to use Gmail push.";
  }
}

export function SettingsAccounts({ state }: { state: AppState }) {
  const dummy = state.dataMode === "dummy";
  const google = state.google;
  const preview = state.uiPreview;
  const signing = state.signingIn && !preview && !google;
  const paneRef = useRef<HTMLDivElement>(null);
  const actionRefs = useRef(new Map<AccountAction, HTMLButtonElement>());
  const [focused, setFocused] = useState<AccountAction | null>(null);
  const actionIds = visibleActions(state);
  const [push, setPush] = useState<GmailPushStatus | null>(null);
  const live = Boolean(state.google) && state.dataMode !== "dummy" && !state.uiPreview;

  useEffect(() => {
    const read = desktopAPI()?.gmailPushStatus;
    if (!live || !read) {
      setPush(null);
      return;
    }
    let canceled = false;
    const load = () => void read().then((status) => !canceled && setPush(status), () => {});
    load();
    const timer = window.setInterval(load, 10_000);
    return () => {
      canceled = true;
      window.clearInterval(timer);
    };
  }, [live]);

  const focusAction = (id: AccountAction | undefined) => {
    if (!id) return;
    setFocused(id);
    const button = actionRefs.current.get(id);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  };

  useEffect(() => {
    if (!signing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key === "Process") return;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      actions().cancelGoogle();
      queueMicrotask(() => focusAction("cancel"));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [signing]);

  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.nativeEvent.isComposing || event.key === "Process") return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") {
      return;
    }
    if (!actionIds.length) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target || target.closest("input, textarea")) return;

    event.preventDefault();
    event.stopPropagation();
    const currentId = target.closest<HTMLElement>("[data-account-action]")?.dataset.accountAction as
      | AccountAction
      | undefined;
    const current = currentId ? actionIds.indexOf(currentId) : -1;
    focusAction(actionIds[stepPersonItem(actionIds.length, current, event.key)]);
  };

  const bindAction = (id: AccountAction) => ({
    "data-account-action": id,
    ref: (el: HTMLButtonElement | null) => {
      if (el) actionRefs.current.set(id, el);
      else actionRefs.current.delete(id);
    },
    onFocus: () => setFocused(id),
  });

  const tone = preview
    ? "off"
    : signing
      ? "partial"
      : google
        ? state.syncLabel
          ? "partial"
          : "connected"
        : state.electron && !state.oauthConfigured
          ? "partial"
          : "off";
  const statusLabel = preview
    ? "Preview"
    : signing
      ? "Connecting"
      : google
        ? state.syncLabel
          ? "Syncing"
          : "Connected"
        : state.electron && !state.oauthConfigured
          ? "Setup"
          : "Off";
  const note = preview
    ? "Seeded threads stay on this machine. Sign-in and sync stay off."
    : google
      ? "Tokens stay in the OS keychain."
      : signing
        ? "Finish in the browser, or cancel to stay signed out."
        : state.oauthConfigured
          ? "Sign in with a Desktop OAuth client. Tokens stay in the OS keychain."
          : "Add GOOGLE_CLIENT_ID to desktop/.env. Copy desktop/.env.example to get started.";

  return (
    <div
      ref={paneRef}
      className={signing ? "settings-accounts is-signing" : "settings-accounts"}
      onKeyDown={onPaneKeyDown}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setFocused(null);
      }}
    >
      <header className="settings-header">
        <div>
          <h2>Accounts</h2>
          <p>
            {preview
              ? "Sample mail on this machine. Google sign-in stays off."
              : "One Google account. Dummy mail is local sample data."}
          </p>
        </div>
      </header>
      <div className="settings-body settings-accounts-body">
        <section className="account-settings-well">
            <div className="account-settings-section-head is-split">
              <div>
                <h3 className="account-settings-kicker">Google</h3>
                <p className="account-settings-note">{note}</p>
              </div>
              <span className={`account-status-chip is-${tone}`}>{statusLabel}</span>
            </div>

            {preview ? (
              <div className="account-identity">
                <span className="account-mark" aria-hidden>
                  <CircleUser size={18} strokeWidth={1.6} />
                </span>
                <div className="account-identity-copy">
                  <strong>UI preview</strong>
                  <span>Inbox, thread, compose, and empty states. Nothing leaves this machine.</span>
                </div>
              </div>
            ) : google ? (
              <div className={focused === "disconnect" ? "account-identity is-selected" : "account-identity"}>
                <span className="account-mark" aria-hidden>
                  <CircleUser size={18} strokeWidth={1.6} />
                </span>
                <div className="account-identity-copy">
                  <strong>{google.displayName}</strong>
                  <span>{google.email}</span>
                </div>
                <button
                  className="ghost-chip"
                  type="button"
                  {...bindAction("disconnect")}
                  onClick={() => void actions().disconnectGoogle()}
                >
                  Disconnect
                </button>
              </div>
            ) : signing ? (
              <div className={focused === "cancel" ? "account-identity is-selected" : "account-identity"}>
                <span className="account-mark" aria-hidden>
                  <CircleUser size={18} strokeWidth={1.6} />
                </span>
                <div className="account-identity-copy">
                  <strong>Waiting on the browser</strong>
                  <span>Finish signing in, then z8l loads this mailbox.</span>
                </div>
                <button className="ghost-chip" type="button" {...bindAction("cancel")} onClick={() => actions().cancelGoogle()}>
                  Cancel
                </button>
              </div>
            ) : (
              <EmptyState
                quiet
                align="start"
                title="No Google account"
                detail={
                  dummy
                    ? "You’re browsing sample mail. Connect Google, then switch to Gmail to see your inbox."
                    : "Connect Google to load your real mailbox."
                }
                action={
                  <button
                    className="primary-chip"
                    type="button"
                    {...bindAction("connect")}
                    onClick={() => void actions().connectGoogle()}
                  >
                    Connect Google
                  </button>
                }
              />
            )}

            {google && !dummy && !preview ? (
              <div className={focused === "resync" ? "account-action-row is-selected" : "account-action-row"}>
                <button
                  className="ghost-chip"
                  type="button"
                  {...bindAction("resync")}
                  onClick={() => void actions().resync()}
                >
                  {state.syncLabel ? "Syncing…" : "Resync"}
                </button>
                {state.syncLabel ? <span className="account-settings-status">{state.syncLabel}</span> : null}
              </div>
            ) : null}

            {live && pushLine(push) ? <p className="account-settings-note">{pushLine(push)}</p> : null}

            {state.authError ? (
              <p className="status-callout is-danger" role="alert">
                {state.authError}
              </p>
            ) : null}
            {!state.authError && state.electron && !state.oauthConfigured && !preview ? (
              <p className="status-callout is-danger" role="alert">
                Add a Desktop OAuth client ID to desktop/.env (GOOGLE_CLIENT_ID). Copy desktop/.env.example, then
                restart npm run dev.
              </p>
            ) : null}
            {!preview && !state.electron ? (
              <p className="status-callout">
                OAuth and Gmail sync run in the Electron app (`npm run dev`), not this browser tab.
              </p>
            ) : null}
        </section>
      </div>
    </div>
  );
}
