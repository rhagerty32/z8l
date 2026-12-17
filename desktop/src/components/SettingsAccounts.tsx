import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Calendar, Check, CircleUser, Clock, Info, Layers, Mail, Sparkles } from "lucide-react";
import { spacesActions, useSpaces } from "../spaces/spacesStore";
import "./spaces/spaces.css";
import { stepPersonItem } from "../personPopoverNav";
import { patchAppPrefs, useAppPrefs } from "../appPrefs";
import { desktopAPI, type GmailPushStatus } from "../desktopApi";
import { DriveFolderPickDialog } from "./DriveFolderBrowser";
import { DriveMark } from "./DriveMark";
import { missingGoogleClientMessage, missingGoogleClientNote } from "../oauthSetupCopy";
import { actions, type AppState } from "../store";
import { settingsFindId } from "../settingsKeyboard";
import { accountAvatarPerson } from "../format";
import { Avatar } from "./Avatar";
import { EmptyIllustration } from "./empty-art/EmptyArt";
import { EmptyState } from "./EmptyState";
import { SettingsBackfill } from "./SettingsBackfill";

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
          <p>The Google account z8l is signed in with.</p>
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
              <GoogleAccountCard state={state} focused={focused} bindAction={bindAction} />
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

            {live && pushLine(push) ? <p className="account-settings-note">{pushLine(push)}</p> : null}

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
        {preview || google ? <CalendarAdds /> : null}
        {google && !preview ? <SettingsBackfill state={state} /> : null}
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

function syncedLabel(state: AppState): string {
  if (state.syncLabel) return `Read, send and sync mail · ${state.syncLabel.toLowerCase()}`;
  return "Read, send and sync mail";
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
          <Mail aria-hidden />
          <div className="sp-acc-copy">
            <span className="sp-t-settings-row">Gmail</span>
            <span className="sp-t-hint sp-c2">{syncedLabel(state)}</span>
          </div>
          <span className="sp-acc-chip">
            <Check aria-hidden />
            <span className="sp-t-chip-meta">Connected</span>
          </span>
        </div>
        <div className="sp-acc-sep" />
        <div className="sp-acc-perm">
          <Calendar aria-hidden />
          <div className="sp-acc-copy">
            <span className="sp-t-settings-row">Google Calendar</span>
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
      </div>
      {calendar.error ? (
        <p className="status-callout is-danger" role="alert">
          {calendar.error}
        </p>
      ) : null}
      <div className="sp-acc-notice">
        <Info aria-hidden />
        <span className="sp-t-hint">
          Google asks once for calendar.events on this same account: z8l reads your events and sends Yes / Maybe / No on invites, nothing else. Your Gmail sync and local mail stay as they are; nothing downloads again.
        </span>
      </div>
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
        <DriveMark size={18} />
        <div className="sp-acc-copy">
          <span className="sp-t-settings-row">Google Drive</span>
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

const CALENDAR_ADDS = [
  { icon: Layers, title: "Meetings in every Space timeline", hint: "Past and upcoming events matched to the Space’s people and domains." },
  { icon: Clock, title: "Next-call countdown", hint: "The Space top bar and rail show when you meet next." },
  { icon: Sparkles, title: "Notes matched to meetings", hint: "Read.ai and Gemini recaps attach to the right event." },
  { icon: Check, title: "RSVP and conflicts on invites", hint: "Invite cards show your day around the meeting and answer Yes / Maybe / No." },
];

function CalendarAdds() {
  return (
    <section className="account-settings-well sp-account sp-acc-sec">
      <div className="sp-acc-head">
        <span className="sp-t-section">What Calendar adds</span>
      </div>
      <div className="sp-acc-card">
        {CALENDAR_ADDS.map(({ icon: Icon, title, hint }, index) => (
          <div key={title}>
            {index ? <div className="sp-acc-sep" /> : null}
            <div className="sp-acc-add">
              <Icon aria-hidden />
              <div className="sp-acc-copy">
                <span className="sp-t-settings-row">{title}</span>
                <span className="sp-t-hint sp-c2">{hint}</span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
