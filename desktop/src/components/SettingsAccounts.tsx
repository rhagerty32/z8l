import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CircleUser, KeyRound, TriangleAlert } from "lucide-react";
import { spacesActions } from "../spaces/spacesStore";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { desktopAPI } from "../desktopApi";
import { DriveFolderPickDialog } from "./DriveFolderBrowser";
import { missingGoogleClientMessage } from "../oauthSetupCopy";
import { authErrorCopy } from "../syncError";
import { actions, type AppState } from "../store";
import { settingsFindId } from "../settingsKeyboard";
import { accountAvatarPerson } from "../format";
import { Avatar } from "./Avatar";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { EmptyState } from "./EmptyState";
import { SettingsBackfill } from "./SettingsBackfill";
import { DownloadFolderSetting, LocalSearchSetting } from "./SettingsGeneral";
import { SettingsTransfer } from "./SettingsTransfer";
import { SettingsMailbox } from "./SettingsMailbox";
import {
  ACCOUNT_PREVIEW_SCOPES,
  accountPermissionRows,
  accountPermissionSummary,
  type AccountPermissionId,
} from "../accountPermissions";
import statusDot from "../assets/account/status-dot.svg";
import refreshIcon from "../assets/account/refresh.svg";
import checkIcon from "../assets/account/check.svg";
import gmailIcon from "../assets/account/gmail.svg";
import filtersIcon from "../assets/account/filters.svg";
import contactsIcon from "../assets/account/contacts.svg";
import calendarIcon from "../assets/account/calendar.svg";
import driveIcon from "../assets/account/drive.svg";
import folderIcon from "../assets/account/folder.svg";
import folderIconDark from "../assets/account/folder-dark.svg";
import chevronIcon from "../assets/account/chevron.svg";
import chevronIconDark from "../assets/account/chevron-dark.svg";
import menuCheckIcon from "../assets/account/menu-check.svg";
import menuCheckIconDark from "../assets/account/menu-check-dark.svg";

type AccountAction = "connect" | "cancel" | "disconnect" | "resync" | "reconnect";

const PERMISSION_ICONS: Record<AccountPermissionId, string> = {
  mail: gmailIcon,
  filters: filtersIcon,
  contacts: contactsIcon,
  calendar: calendarIcon,
  drive: driveIcon,
};

const GOOGLE_PERMISSIONS_URL = "https://myaccount.google.com/permissions";

function googleAccountPerson(state: AppState, google: NonNullable<AppState["google"]>) {
  const account =
    state.account && state.account.email.toLowerCase() === google.email.toLowerCase() ? state.account : null;
  return accountAvatarPerson(account, google, state.people)!;
}

function visibleActions(state: AppState): AccountAction[] {
  if (state.uiPreview) return [];
  if (state.signingIn && !state.google) return ["cancel"];
  if (state.google) {
    if (state.signingIn) return ["cancel", "resync", "disconnect"];
    return state.authError ? ["reconnect", "resync", "disconnect"] : ["resync", "disconnect"];
  }
  return ["connect"];
}

export function SettingsAccounts({ state }: { state: AppState }) {
  const google = state.google;
  const preview = state.uiPreview;
  const signing = state.signingIn && !preview;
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
    focusAction(actionIds[stepAccountAction(actionIds.length, current, event.key)]);
  };

  const bindAction = (id: AccountAction) => ({
    "data-account-action": id,
    ref: (el: HTMLButtonElement | null) => {
      if (el) actionRefs.current.set(id, el);
      else actionRefs.current.delete(id);
    },
    onFocus: () => setFocused(id),
  });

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
      <header className="settings-header account-page-header">
        <div>
          <h2>Account</h2>
        </div>
      </header>
      <div className="settings-body settings-accounts-body">
        {preview || google ? (
          <GoogleAccountCard state={state} focused={focused} bindAction={bindAction} />
        ) : (
          <section className="account-settings-well" data-settings-find={settingsFindId("Google")}>
            {signing ? (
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
          </section>
        )}

        {state.authError || (state.signingIn && google && !preview) ? (
          <AuthErrorCard state={state} focused={focused} bindAction={bindAction} />
        ) : null}
        {!state.authError && state.electron && !state.oauthConfigured && !preview ? (
          <p className="status-callout is-danger" role="alert">
            {missingGoogleClientMessage()}
          </p>
        ) : null}

        {google && !preview ? <SettingsBackfill state={state} /> : null}
        {google && !preview ? <SettingsMailbox /> : null}
        <LocalSearchSetting />
        <DownloadFolderSetting />
        <SettingsTransfer preview={preview} />
      </div>
    </div>
  );
}

function AuthErrorCard({
  state,
  focused,
  bindAction,
}: {
  state: AppState;
  focused: AccountAction | null;
  bindAction: (id: AccountAction) => {
    "data-account-action": AccountAction;
    ref: (el: HTMLButtonElement | null) => void;
    onFocus: () => void;
  };
}) {
  const copy = authErrorCopy(state.authError ?? "invalid_grant");
  const busy = state.signingIn;
  const Icon = copy.kind === "expired" ? KeyRound : TriangleAlert;
  return (
    <section className="account-auth-error" role="alert">
      <span className="account-auth-error-icon" aria-hidden>
        <Icon size={16} strokeWidth={1.8} />
      </span>
      <div className="account-auth-error-copy">
        <strong>{copy.title}</strong>
        <span>{busy ? "Finish signing in in your browser — or cancel if that tab is gone." : copy.detail}</span>
        {copy.code && !busy ? <span className="account-auth-error-code">Error code: {copy.code}</span> : null}
      </div>
      {copy.action && !state.uiPreview ? (
        <div className="account-auth-error-actions">
          {busy ? (
            <button
              className={focused === "cancel" ? "ghost-chip is-selected" : "ghost-chip"}
              type="button"
              {...bindAction("cancel")}
              onClick={() => actions().cancelGoogle()}
            >
              Cancel
            </button>
          ) : null}
          <button
            className={focused === "reconnect" ? "primary-chip is-selected" : "primary-chip"}
            type="button"
            {...(busy ? {} : bindAction("reconnect"))}
            disabled={busy}
            onClick={() =>
              void (copy.action === "reconnect" ? actions().connectGoogle() : actions().resync())
            }
          >
            {busy ? "Waiting on Google…" : copy.actionLabel}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function stepAccountAction(length: number, current: number, key: string): number {
  if (key === "Home") return 0;
  if (key === "End") return length - 1;
  if (key === "ArrowUp") return current <= 0 ? length - 1 : current - 1;
  return current < 0 || current >= length - 1 ? 0 : current + 1;
}

type BindAction = (id: AccountAction) => {
  "data-account-action": AccountAction;
  ref: (el: HTMLButtonElement | null) => void;
  onFocus: () => void;
};

function signedInLabel(state: AppState): string {
  return state.google?.displayName || state.account?.displayName || "";
}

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
  const google = state.google;
  const person = google
    ? googleAccountPerson(state, google)
    : { name: "Preview account", email: "preview@z8l.local", initials: "PA", color: "green" as const };
  const email = google?.email ?? person.email;
  const name = preview ? "Preview account" : signedInLabel(state) || email;
  const [scopes, setScopes] = useState<string[]>(preview ? [...ACCOUNT_PREVIEW_SCOPES] : []);
  const [scopesTick, setScopesTick] = useState(0);
  const [busy, setBusy] = useState<AccountPermissionId | "all" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const permissions = accountPermissionRows(scopes);
  const missing = permissions.filter((row) => !row.granted && row.id !== "mail");
  const reloadScopes = () => setScopesTick((tick) => tick + 1);
  const authCopy = state.authError ? authErrorCopy(state.authError) : null;
  const status = preview ? "Preview" : state.signingIn && google ? "Reconnecting…" : authCopy ? (authCopy.kind === "expired" ? "Reconnect needed" : "Sync paused") : state.syncLabel ? "Syncing" : "Synced";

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

  const allow = async (id: AccountPermissionId, nested = false) => {
    if (preview || (busy && !nested)) return false;
    if (!nested) setBusy(id);
    setError(null);
    try {
      if (id === "filters") {
        const result = await desktopAPI()?.grantGmailSettings?.();
        if (result && !result.ok) {
          setError(result.error);
          return false;
        }
      } else if (id === "calendar") {
        await spacesActions.grantCalendar();
      } else if (id === "drive") {
        const created = await desktopAPI()?.driveEnsureFolder?.("z8l");
        if (!created) {
          setError("Drive needs the desktop app.");
          return false;
        }
        if (!created.ok) {
          setError(created.error);
          return false;
        }
        patchAppPrefs({ driveFolder: { id: created.id, name: created.name } });
      } else if (id === "contacts" || id === "mail") {
        await actions().connectGoogle();
      }
      reloadScopes();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google did not grant that permission.");
      return false;
    } finally {
      if (!nested) setBusy(null);
    }
  };

  const allowAll = async () => {
    if (preview || busy || !missing.length) return;
    setBusy("all");
    setError(null);
    try {
      for (const row of missing) {
        const ok = await allow(row.id, true);
        if (!ok) break;
      }
    } finally {
      setBusy(null);
      reloadScopes();
    }
  };

  return (
    <div className="account-page" data-settings-find={settingsFindId("Google")}>
      <div className="account-profile">
        <div className="account-profile-id">
          <Avatar person={person} size={30} />
          <span className="account-profile-name">{name}</span>
          <span className="account-profile-email">{email}</span>
          <span className="account-profile-sep" aria-hidden>
            ·
          </span>
          {authCopy ? (
            <span className="account-status-dot is-error" aria-hidden />
          ) : (
            <img className="account-status-dot" src={statusDot} width={5} height={5} alt="" />
          )}
          <span className={authCopy ? "account-profile-status is-error" : "account-profile-status"}>{status}</span>
        </div>
        {google && !preview ? (
          <div className="account-profile-actions">
            <button
              className={focused === "resync" ? "account-resync is-selected" : "account-resync"}
              type="button"
              {...bindAction("resync")}
              disabled={Boolean(state.syncLabel)}
              onClick={() => void actions().resync()}
            >
              <img src={refreshIcon} width={11} height={11} alt="" />
              {state.syncLabel ? "Syncing" : "Resync"}
            </button>
            <button
              className={focused === "disconnect" ? "account-signout is-selected" : "account-signout"}
              type="button"
              {...bindAction("disconnect")}
              onClick={() => void actions().disconnectGoogle()}
            >
              Sign out
            </button>
          </div>
        ) : null}
      </div>

      <section className="account-perms" data-settings-find={settingsFindId("Permissions")}>
        <div className="account-perms-head">
          <span>Google permissions</span>
          <div className="account-perms-meta">
            <span>{accountPermissionSummary(permissions)}</span>
            {missing.length ? (
              <>
                <span aria-hidden>·</span>
                <button className="account-allow-all" type="button" disabled={preview || busy !== null} onClick={() => void allowAll()}>
                  {busy === "all" ? "Waiting" : "Allow all"}
                </button>
              </>
            ) : null}
          </div>
        </div>
        <ul className="account-perms-list">
          {permissions.map((row) => (
            <li key={row.id} className={row.granted ? "account-perm" : "account-perm is-missing"}>
              <span className="account-perm-icon">
                <img src={PERMISSION_ICONS[row.id]} width={14} height={14} alt="" />
              </span>
              <span className="account-perm-title">{row.title}</span>
              <span className="account-perm-detail">{row.detail}</span>
              {row.granted ? (
                <span className="account-perm-allowed">
                  <img src={checkIcon} width={13} height={13} alt="" />
                  Allowed
                </span>
              ) : (
                <button
                  className="account-allow"
                  type="button"
                  disabled={preview || busy !== null}
                  onClick={() => void allow(row.id)}
                >
                  {busy === row.id ? "Waiting" : "Allow"}
                </button>
              )}
            </li>
          ))}
        </ul>
        {permissions.find((row) => row.id === "drive")?.granted ? <DriveFolderSetting preview={preview} /> : null}
      </section>

      <p className="account-revoke">
        Manage or remove z8l's access in{" "}
        <a href={GOOGLE_PERMISSIONS_URL} target="_blank" rel="noreferrer">
          Google Account ↗
        </a>
      </p>

      {error ? (
        <div className="account-auth-error is-compact" role="alert">
          <span className="account-auth-error-icon" aria-hidden>
            <TriangleAlert size={15} strokeWidth={1.8} />
          </span>
          <div className="account-auth-error-copy">
            <strong>{authErrorCopy(error).title}</strong>
            <span>{authErrorCopy(error).detail}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function AccountThemeIcon({
  light,
  dark,
  width,
  height,
}: {
  light: string;
  dark: string;
  width: number;
  height: number;
}) {
  return (
    <>
      <img className="account-theme-icon-light" src={light} width={width} height={height} alt="" />
      <img className="account-theme-icon-dark" src={dark} width={width} height={height} alt="" />
    </>
  );
}

function driveSaveLabel(folder: { name: string } | null, preview: boolean) {
  if (folder) return `My Drive / ${folder.name}`;
  return preview ? "My Drive / z8l" : "Choose a folder";
}

function DriveFolderSetting({ preview }: { preview: boolean }) {
  const prefs = useAppPrefs();
  const api = desktopAPI();
  const ready = Boolean(api?.driveUpload) || preview;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [menuBox, setMenuBox] = useState<{ top: number; right: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const folder = prefs.driveFolder ?? (preview ? { id: "preview", name: "z8l" } : null);
  const label = driveSaveLabel(folder, preview);
  const ask = prefs.driveFolderMode === "ask";

  useEffect(() => {
    if (preview || prefs.driveFolder) return;
    const ensure = desktopAPI()?.driveEnsureFolder;
    if (!ensure) return;
    let canceled = false;
    void ensure("z8l").then((created) => {
      if (canceled) return;
      if (!created.ok) {
        setError(created.error);
        return;
      }
      patchAppPrefs({ driveFolder: { id: created.id, name: created.name } });
    });
    return () => {
      canceled = true;
    };
  }, [preview, prefs.driveFolder]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const box = trigger.getBoundingClientRect();
      setMenuBox({ top: box.bottom + 4, right: window.innerWidth - box.right });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const choose = (next: { id: string; name: string }) => {
    if (!preview) patchAppPrefs({ driveFolder: next, driveFolderMode: "always" });
    setPicking(false);
    setOpen(false);
    setError(null);
  };

  if (!ready) return <p className="account-drive-note">Restart z8l to enable Drive.</p>;

  return (
    <>
      <div className="account-drive-save">
        <span>Save to</span>
        <button
          ref={triggerRef}
          className={open ? "account-drive-trigger is-open" : "account-drive-trigger"}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <AccountThemeIcon light={folderIcon} dark={folderIconDark} width={13} height={13} />
          <span>{label}</span>
          <AccountThemeIcon light={chevronIcon} dark={chevronIconDark} width={12} height={12} />
        </button>
        {open && menuBox
          ? createPortal(
              <div
                ref={menuRef}
                className="account-drive-menu"
                role="menu"
                style={{ top: menuBox.top, right: menuBox.right }}
              >
                {folder ? (
                  <button
                    className={ask ? "account-drive-menu-item" : "account-drive-menu-item is-on"}
                    type="button"
                    role="menuitemradio"
                    aria-checked={!ask}
                    onClick={() => {
                      if (!preview) patchAppPrefs({ driveFolderMode: "always" });
                      setOpen(false);
                    }}
                  >
                    <span className="account-drive-menu-check">
                      {ask ? null : <AccountThemeIcon light={menuCheckIcon} dark={menuCheckIconDark} width={12} height={12} />}
                    </span>
                    <span className="account-drive-menu-path">{label}</span>
                  </button>
                ) : null}
                <button
                  className="account-drive-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    setPicking(true);
                  }}
                >
                  <span className="account-drive-menu-check" />
                  Choose another folder…
                </button>
                <div className="account-drive-menu-rule" />
                <button
                  className={ask ? "account-drive-menu-item is-on" : "account-drive-menu-item"}
                  type="button"
                  role="menuitemradio"
                  aria-checked={ask}
                  onClick={() => {
                    if (!preview) patchAppPrefs({ driveFolderMode: "ask" });
                    setOpen(false);
                  }}
                >
                  <span className="account-drive-menu-check">
                    {ask ? <AccountThemeIcon light={menuCheckIcon} dark={menuCheckIconDark} width={12} height={12} /> : null}
                  </span>
                  Ask me every time
                </button>
              </div>,
              document.body,
            )
          : null}
        {picking ? <DriveFolderPickDialog onUse={choose} onClose={() => setPicking(false)} /> : null}
      </div>
      {error ? (
        <div className="account-auth-error is-compact" role="alert">
          <span className="account-auth-error-icon" aria-hidden>
            <TriangleAlert size={15} strokeWidth={1.8} />
          </span>
          <div className="account-auth-error-copy">
            <strong>{authErrorCopy(error).title}</strong>
            <span>{authErrorCopy(error).detail}</span>
          </div>
        </div>
      ) : null}
    </>
  );
}
