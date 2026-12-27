import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Calendar, Check, ChevronDown, CircleUser } from "lucide-react";
import { spacesActions, useSpaces } from "../spaces/spacesStore";
import "./spaces/spaces.css";
import { stepPersonItem } from "../personPopoverNav";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { desktopAPI } from "../desktopApi";
import { DriveFolderPickDialog } from "./DriveFolderBrowser";
import { CalendarMark, DriveMark, GmailMark } from "./DriveMark";
import { missingGoogleClientMessage } from "../oauthSetupCopy";
import { actions, type AppState } from "../store";
import { settingsFindId } from "../settingsKeyboard";
import { accountAvatarPerson } from "../format";
import { Avatar } from "./Avatar";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { EmptyState } from "./EmptyState";
import { SettingsBackfill } from "./SettingsBackfill";
import { DownloadFolderSetting, LocalSearchSetting } from "./SettingsGeneral";
import { SettingsTransfer } from "./SettingsTransfer";
import { InfoTip } from "./InfoTip";
import { SettingsMailbox } from "./SettingsMailbox";
import {
  ACCOUNT_PREVIEW_SCOPES,
  accountPermissionRows,
  accountPermissionSummary,
  type AccountPermissionId,
} from "../accountPermissions";

type AccountAction = "connect" | "cancel" | "disconnect" | "resync";

function googleAccountPerson(state: AppState, google: NonNullable<AppState["google"]>) {
  const account =
    state.account && state.account.email.toLowerCase() === google.email.toLowerCase() ? state.account : null;
  return accountAvatarPerson(account, google, state.people)!;
}

function visibleActions(state: AppState): AccountAction[] {
  if (state.uiPreview) return [];
  if (state.signingIn && !state.google) return ["cancel"];
  if (state.google) return ["resync", "disconnect"];
  return ["connect"];
}

export function SettingsAccounts({ state }: { state: AppState }) {
  const google = state.google;
  const preview = state.uiPreview;
  const signing = state.signingIn && !preview && !google;
  const paneRef = useRef<HTMLDivElement>(null);
  const actionRefs = useRef(new Map<AccountAction, HTMLButtonElement>());
  const [focused, setFocused] = useState<AccountAction | null>(null);
  const actionIds = visibleActions(state);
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
  const googleInfo = !preview && !state.electron
    ? "Tokens stay in the OS keychain. Sign-in and sync need the desktop app."
    : "Tokens stay in the OS keychain.";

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
          <h2>Account</h2>
        </div>
      </header>
      <div className="settings-body settings-accounts-body">
        <section className={preview || google ? "account-settings-well sp-account" : "account-settings-well"} data-settings-find={settingsFindId("Google")}>
            {preview || google ? null : <div className="account-settings-section-head is-split">
              <div>
                <h3 className="account-settings-kicker">
                  Google
                  <InfoTip text={googleInfo} />
                </h3>
              </div>
              <span className={`account-status-chip is-${tone}`}>{statusLabel}</span>
            </div>}

            {preview || google ? (
              <GoogleAccountCard state={state} focused={focused} bindAction={bindAction} />
            ) : signing ? (
              <div className={focused === "cancel" ? "account-identity is-selected" : "account-identity"}>
                <span className="account-mark" aria-hidden>
                  <CircleUser size={18} strokeWidth={1.6} />
                </span>
                <div className="account-identity-copy">
                  <strong>Waiting on the browser</strong>
                </div>
                <button className="ghost-chip" type="button" {...bindAction("cancel")} onClick={() => actions().cancelGoogle()}>
                  Cancel
                </button>
              </div>
            ) : (
              <EmptyState
                className="account-connect"
                title="No Google account"
                art={<EmptyIllustration name="connect-google" />}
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

            {state.authError ? (
              <p className="status-callout is-danger" role="alert">
                {state.authError}
              </p>
            ) : null}
            {!state.authError && state.electron && !state.oauthConfigured && !preview ? (
              <p className="status-callout is-danger" role="alert">
                {missingGoogleClientMessage()}
              </p>
            ) : null}
        </section>
        {google && !preview ? <SettingsBackfill state={state} /> : null}
        {google && !preview ? <SettingsMailbox /> : null}
        <LocalSearchSetting />
        <DownloadFolderSetting />
        <SettingsTransfer preview={preview} />
      </div>
    </div>
  );
}

type BindAction = (id: AccountAction) => {
  "data-account-action": AccountAction;
  ref: (el: HTMLButtonElement | null) => void;
  onFocus: () => void;
};

function signedInLabel(state: AppState): string {
  return state.google?.displayName || state.account?.displayName || "";
}

/** State only (sync progress / missing filter access); what Gmail does lives in its InfoTip. */
function gmailStateLabel(state: AppState, filtersGranted: boolean): string {
  return [state.syncLabel, filtersGranted ? null : "filters need access"].filter(Boolean).join(" · ");
}

/**
 * Settings › Account (Figma S7b). Strictly one Google account: the identity row, Gmail, and an
 * incremental "Add Google Calendar" row that asks for calendar.events on that same account (or
 * upgrades a calendar.readonly grant so invite RSVPs work).
 */
function GoogleAccountCard({
  state,
  focused,
  bindAction,
}: {
  state: AppState;
  focused: AccountAction | null;
  bindAction: BindAction;
}) {
  const preview = state.uiPreview;
  const calendar = useSpaces((s) => s.calendar);
  const google = state.google;
  const person = google
    ? googleAccountPerson(state, google)
    : { name: "Preview account", email: "preview@z8l.local", initials: "PA", color: "green" as const };
  const email = google?.email ?? person.email;
  const [scopes, setScopes] = useState<string[]>(preview ? [...ACCOUNT_PREVIEW_SCOPES] : []);
  const [scopesTick, setScopesTick] = useState(0);
  const permissions = accountPermissionRows(scopes);
  const filtersGranted = permissions.find((row) => row.id === "filters")?.granted === true;
  const reloadScopes = () => setScopesTick((tick) => tick + 1);

  useEffect(() => {
    if (preview) {
      setScopes([...ACCOUNT_PREVIEW_SCOPES]);
      return;
    }
    const read = desktopAPI()?.googleScopes;
    if (!read) {
      setScopes([]);
      return;
    }
    let canceled = false;
    void read().then(
      (next) => {
        if (!canceled) setScopes(next);
      },
      () => {
        if (!canceled) setScopes([]);
      },
    );
    return () => {
      canceled = true;
    };
  }, [preview, email, scopesTick]);

  return (
    <>
      <div className="sp-acc-head">
        <span className="sp-t-section sp-grow">Google account</span>
      </div>
      <div className="sp-acc-card">
        <div className={focused === "disconnect" ? "sp-acc-id is-selected" : "sp-acc-id"}>
          <Avatar person={person} size={32} />
          <div className="sp-acc-copy">
            <span className="sp-t-settings-row sp-trunc">{email}</span>
            {preview || signedInLabel(state) ? (
              <span className="sp-t-hint sp-c2 sp-trunc">{preview ? "UI preview · sample mail on this machine · sign-in off" : signedInLabel(state)}</span>
            ) : null}
          </div>
          {google && !preview ? (
            <>
              <button
                className="sp-btn is-ghost"
                type="button"
                {...bindAction("resync")}
                disabled={Boolean(state.syncLabel)}
                title={state.syncLabel || "Pull new mail from Gmail"}
                onClick={() => void actions().resync()}
              >
                {state.syncLabel ? "Syncing" : "Resync"}
              </button>
              <button className="sp-btn is-ghost" type="button" {...bindAction("disconnect")} onClick={() => void actions().disconnectGoogle()}>
                Sign out
              </button>
            </>
          ) : null}
        </div>
        <div className="sp-acc-sep" />
        <div className="sp-acc-perm">
          <GmailMark size={20} />
          <div className="sp-acc-copy">
            <span className="sp-acc-title">
              <span className="sp-t-settings-row">Gmail</span>
              <InfoTip text="Reads, sends, and syncs mail. Tokens stay in the OS keychain." />
            </span>
            {gmailStateLabel(state, preview || filtersGranted) ? (
              <span className="sp-t-hint sp-c2">{gmailStateLabel(state, preview || filtersGranted)}</span>
            ) : null}
          </div>
          <span className="sp-acc-chip">
            <Check aria-hidden />
            <span className="sp-t-chip-meta">Connected</span>
          </span>
        </div>
        <div className="sp-acc-sep" />
        <div className="sp-acc-perm">
          <CalendarMark size={20} />
          <div className="sp-acc-copy">
            <span className="sp-acc-title">
              <span className="sp-t-settings-row">Google Calendar</span>
              <InfoTip text="Reads events and RSVPs to invites. Nothing else changes." />
            </span>
          </div>
          {calendar.granted && calendar.rsvp ? (
            <span className="sp-acc-chip">
              <Check aria-hidden />
              <span className="sp-t-chip-meta">Connected</span>
            </span>
          ) : (
            <button className="sp-btn is-primary" type="button" disabled={calendar.pending} onClick={() => void spacesActions.grantCalendar()}>
              <Calendar aria-hidden />
              {calendar.pending ? "Waiting on Google…" : calendar.granted ? "Allow RSVP" : "Add Google Calendar"}
            </button>
          )}
        </div>
        <DriveAccountRow />
        <AccountPermissions
          preview={preview}
          rows={permissions}
          onGranted={reloadScopes}
        />
      </div>
      {calendar.error ? (
        <p className="status-callout is-danger" role="alert">
          {calendar.error}
        </p>
      ) : null}
    </>
  );
}

function DriveAccountRow() {
  const prefs = useAppPrefs();
  const api = desktopAPI();
  const ready = Boolean(api?.driveUpload);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = async () => {
    if (!api?.driveEnsureFolder || busy) return;
    setBusy(true);
    setError(null);
    const created = await api.driveEnsureFolder("z8l");
    setBusy(false);
    if (!created.ok) {
      setError(created.error);
      return;
    }
    patchAppPrefs({ driveFolder: { id: created.id, name: created.name } });
  };
  const choose = (folder: { id: string; name: string }) => {
    patchAppPrefs({ driveFolder: folder });
    setPicking(false);
    setError(null);
  };
  return (
    <>
      <div className="sp-acc-sep" />
      <div className="sp-acc-perm">
        <DriveMark size={20} />
        <div className="sp-acc-copy">
          <span className="sp-acc-title">
            <span className="sp-t-settings-row">Google Drive</span>
            <InfoTip text="Uploads thread files to a Drive folder you choose." />
          </span>
          {prefs.driveFolder ? <span className="sp-t-hint sp-c2">{`My Drive / ${prefs.driveFolder.name}`}</span> : null}
        </div>
        {prefs.driveFolder ? (
          <span className="sp-acc-chip">
            <Check aria-hidden />
            <span className="sp-t-chip-meta">Connected</span>
          </span>
        ) : (
          <button className="sp-btn is-primary" type="button" disabled={!ready || busy} onClick={() => void connect()}>
            {busy ? "Waiting on Google…" : "Add Google Drive"}
          </button>
        )}
      </div>
      {ready ? (
        <div className="sp-acc-drive-tools">
          <div className="sp-acc-drive-mode" role="group" aria-label="Drive folder">
            <button
              type="button"
              className={prefs.driveFolderMode === "always" ? "is-active" : ""}
              aria-pressed={prefs.driveFolderMode === "always"}
              onClick={() => patchAppPrefs({ driveFolderMode: "always" })}
            >
              Always
            </button>
            <button
              type="button"
              className={prefs.driveFolderMode === "ask" ? "is-active" : ""}
              aria-pressed={prefs.driveFolderMode === "ask"}
              onClick={() => patchAppPrefs({ driveFolderMode: "ask" })}
            >
              Ask every time
            </button>
          </div>
          <button className="sp-acc-drive-choose" type="button" disabled={busy} onClick={() => setPicking(true)}>
            Choose folder
          </button>
        </div>
      ) : (
        <p className="sp-t-hint sp-c2 sp-acc-drive-note">Restart z8l to enable Drive.</p>
      )}
      {picking ? <DriveFolderPickDialog onUse={choose} onClose={() => setPicking(false)} /> : null}
      {error ? (
        <p className="status-callout is-danger" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

function AccountPermissions({
  preview,
  rows,
  onGranted,
}: {
  preview: boolean;
  rows: ReturnType<typeof accountPermissionRows>;
  onGranted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<AccountPermissionId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const summary = accountPermissionSummary(rows);

  const allow = async (id: AccountPermissionId) => {
    if (preview || busy) return;
    setBusy(id);
    setError(null);
    try {
      if (id === "filters") {
        const result = await desktopAPI()?.grantGmailSettings?.();
        if (result && !result.ok) setError(result.error);
        else onGranted();
      } else if (id === "calendar") {
        await spacesActions.grantCalendar();
        onGranted();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google did not grant that permission.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="sp-acc-perms-block" data-settings-find={settingsFindId("Permissions")}>
      <div className="sp-acc-sep" />
      <button
        type="button"
        className={open ? "sp-acc-perms-toggle is-open" : "sp-acc-perms-toggle"}
        aria-expanded={open}
        aria-controls="account-permissions"
        onClick={() => {
          setOpen((on) => {
            if (!on) onGranted();
            return !on;
          });
        }}
      >
        <span className="sp-acc-copy">
          <span className="sp-t-settings-row">Permissions</span>
          <span className="sp-t-hint sp-c2">{summary}</span>
        </span>
        <ChevronDown className="sp-acc-perms-chevron" aria-hidden />
      </button>
      <div id="account-permissions" className={open ? "sp-acc-perms is-open" : "sp-acc-perms"} aria-hidden={!open}>
        <div className="sp-acc-perms-clip">
          <ul className="sp-acc-perms-list">
            {rows.map((row) => (
              <li key={row.id} className="sp-acc-perm-row">
                <div className="sp-acc-copy">
                  <span className="sp-t-settings-row">{row.title}</span>
                  <span className="sp-t-hint sp-c2">{row.detail}</span>
                </div>
                {row.granted ? (
                  <span className="sp-acc-chip">
                    <Check aria-hidden />
                    <span className="sp-t-chip-meta">Granted</span>
                  </span>
                ) : row.id === "filters" || row.id === "calendar" ? (
                  <button
                    className="sp-btn is-primary"
                    type="button"
                    disabled={preview || busy !== null}
                    onClick={() => void allow(row.id)}
                  >
                    {busy === row.id ? "Waiting on Google…" : "Allow"}
                  </button>
                ) : (
                  <span className="sp-acc-chip is-off">
                    <span className="sp-t-chip-meta">Not granted</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {error ? (
            <p className="status-callout is-danger" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

