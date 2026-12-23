import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Calendar, Check, ChevronDown, CircleUser, Clock, Info, Layers, Sparkles } from "lucide-react";
import { spacesActions, useSpaces } from "../spaces/spacesStore";
import "./spaces/spaces.css";
import { stepPersonItem } from "../personPopoverNav";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { desktopAPI, type GmailPushStatus } from "../desktopApi";
import { DriveFolderPickDialog } from "./DriveFolderBrowser";
import { CalendarMark, DriveMark, GmailMark } from "./DriveMark";
import { missingGoogleClientMessage, missingGoogleClientNote } from "../oauthSetupCopy";
import { actions, type AppState } from "../store";
import { settingsFindId } from "../settingsKeyboard";
import { accountAvatarPerson } from "../format";
import { placeAnchoredPopover } from "./ContextMenu";
import { Avatar } from "./Avatar";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { EmptyState } from "./EmptyState";
import { SettingsBackfill } from "./SettingsBackfill";
import { DownloadFolderSetting, LocalSearchSetting } from "./SettingsGeneral";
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

function pushLine(status: GmailPushStatus | null): string | null {
  if (status?.state === "active") return "Live updates: Gmail push is on. A slow check every 2 minutes backs it up.";
  return status ? "Live updates: checking every minute." : null;
}

export function SettingsAccounts({ state }: { state: AppState }) {
  const google = state.google;
  const preview = state.uiPreview;
  const signing = state.signingIn && !preview && !google;
  const paneRef = useRef<HTMLDivElement>(null);
  const actionRefs = useRef(new Map<AccountAction, HTMLButtonElement>());
  const [focused, setFocused] = useState<AccountAction | null>(null);
  const actionIds = visibleActions(state);
  const [push, setPush] = useState<GmailPushStatus | null>(null);
  const live = Boolean(state.google) && !state.uiPreview;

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
          : missingGoogleClientNote();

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
          <p>Your Google account and local mail data.</p>
        </div>
      </header>
      <div className="settings-body settings-accounts-body">
        <section className={preview || google ? "account-settings-well sp-account" : "account-settings-well"} data-settings-find={settingsFindId("Google")}>
            {preview || google ? null : <div className="account-settings-section-head is-split">
              <div>
                <h3 className="account-settings-kicker">Google</h3>
                <p className="account-settings-note">{note}</p>
              </div>
              <span className={`account-status-chip is-${tone}`}>{statusLabel}</span>
            </div>}

            {preview || google ? (
              <GoogleAccountCard state={state} focused={focused} bindAction={bindAction} pushNote={pushLine(push)} />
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
                className="account-connect"
                title="No Google account"
                detail="Connect Google to load your mailbox."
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
            {!preview && !state.electron ? (
              <p className="status-callout">
                OAuth and Gmail sync run in the Electron app (`npm run dev`), not this browser tab.
              </p>
            ) : null}
        </section>
        {google && !preview ? <SettingsBackfill state={state} /> : null}
        {google && !preview ? <SettingsMailbox /> : null}
        <LocalSearchSetting />
        <DownloadFolderSetting />
      </div>
    </div>
  );
}

type BindAction = (id: AccountAction) => {
  "data-account-action": AccountAction;
  ref: (el: HTMLButtonElement | null) => void;
  onFocus: () => void;
};

/** "Nov 12" from the sign-in time, when we have it. */
function signedInLabel(state: AppState): string {
  const name = state.google?.displayName || state.account?.displayName || "";
  return [name, "signed in with Google"].filter(Boolean).join(" · ");
}

function syncedLabel(state: AppState, filtersGranted: boolean): string {
  const mail = state.syncLabel ? `Read, send and sync mail · ${state.syncLabel.toLowerCase()}` : "Read, send and sync mail";
  return filtersGranted ? mail : `${mail} · filters need access`;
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
  pushNote,
}: {
  state: AppState;
  focused: AccountAction | null;
  bindAction: BindAction;
  pushNote: string | null;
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
        <span className="sp-t-hint sp-c2">One account per z8l</span>
      </div>
      <div className="sp-acc-card">
        <div className={focused === "disconnect" ? "sp-acc-id is-selected" : "sp-acc-id"}>
          <Avatar person={person} size={32} />
          <div className="sp-acc-copy">
            <span className="sp-t-settings-row sp-trunc">{email}</span>
            <span className="sp-t-hint sp-c2 sp-trunc">{preview ? "UI preview · sample mail on this machine · sign-in off" : signedInLabel(state)}</span>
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
              <PermInfo label="Gmail">
                <p>Google asks once for Gmail on this account. z8l reads, sends, and syncs mail. Tokens stay in the OS keychain.</p>
                {pushNote ? <p>{pushNote}</p> : null}
              </PermInfo>
            </span>
            <span className="sp-t-hint sp-c2">{syncedLabel(state, preview || filtersGranted)}</span>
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
              <PermInfo label="Google Calendar">
                <p>
                  Google asks once for calendar.events on this same account. z8l reads your events and sends Yes / Maybe / No on invites, nothing else. Your Gmail sync and local mail stay as they are. Nothing downloads again.
                </p>
                <ul>
                  {CALENDAR_ADDS.map(({ icon: Icon, title, hint }) => (
                    <li key={title}>
                      <Icon aria-hidden />
                      <span>
                        <strong>{title}</strong>
                        {hint}
                      </span>
                    </li>
                  ))}
                </ul>
              </PermInfo>
            </span>
            <span className="sp-t-hint sp-c2">
              {calendar.granted && calendar.rsvp
                ? "Events and RSVP (calendar.events) · granted"
                : calendar.granted
                  ? "Read-only (calendar.readonly) · RSVP needs calendar.events"
                  : "Events and RSVP (calendar.events) · not granted yet"}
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
            <PermInfo label="Google Drive">
              <p>
                Google asks once for Drive on this same account. z8l uploads a file from the right half of a thread into the folder you choose. Mail and Calendar stay as they are.
              </p>
              <ul>
                <li>
                  <span>
                    <strong>Always</strong>
                    Later files use the folder you chose.
                  </span>
                </li>
                <li>
                  <span>
                    <strong>Ask every time</strong>
                    Each file can go to a different folder.
                  </span>
                </li>
              </ul>
            </PermInfo>
          </span>
          <span className="sp-t-hint sp-c2">
            {prefs.driveFolder
              ? `My Drive / ${prefs.driveFolder.name}`
              : "The right half of a thread uploads the file. The first upload asks Google."}
          </span>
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
        <p className="sp-t-hint sp-c2 sp-acc-drive-note">Quit z8l and open it again. This window started before Drive was added.</p>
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

const CALENDAR_ADDS = [
  { icon: Layers, title: "Meetings in every Space timeline", hint: "Past and upcoming events matched to the Space’s people and domains." },
  { icon: Clock, title: "Next-call countdown", hint: "The Space top bar and rail show when you meet next." },
  { icon: Sparkles, title: "Notes matched to meetings", hint: "Read.ai and Gemini recaps attach to the right event." },
  { icon: Check, title: "RSVP and conflicts on invites", hint: "Invite cards show your day around the meeting and answer Yes / Maybe / No." },
];

function PermInfo({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const place = () => {
      const anchor = buttonRef.current?.getBoundingClientRect();
      const pop = popRef.current?.getBoundingClientRect();
      if (!anchor) return;
      setBox(placeAnchoredPopover(anchor, pop?.width || 320, pop?.height || 180, "start"));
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
      if (buttonRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={open ? "sp-acc-info is-open" : "sp-acc-info"}
        aria-label={`About ${label}`}
        aria-expanded={open}
        onClick={() => setOpen((on) => !on)}
      >
        <Info aria-hidden />
      </button>
      {open
        ? createPortal(
            <div
              ref={popRef}
              className="sp-acc-info-pop"
              role="dialog"
              aria-label={label}
              data-z8l-menu=""
              style={box ?? { left: -9999, top: 0 }}
            >
              {children}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
