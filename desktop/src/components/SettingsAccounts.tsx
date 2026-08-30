import { CircleUser } from "lucide-react";
import { accountPerson } from "../format";
import { actions, type AppState } from "../store";
import { Avatar } from "./Avatar";

export function SettingsAccounts({ state }: { state: AppState }) {
  const dummy = state.dataMode === "dummy";
  const google = state.google;

  return (
    <>
      <header className="settings-header">
        <div>
          <h2>Accounts</h2>
          <p>One Google account for now. Dummy mail is local sample data.</p>
        </div>
      </header>
      <div className="settings-body">
        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Current mailbox</strong>
            <span>The identity in the sidebar. Google sign-in is below.</span>
          </div>
          {state.account ? (
            <ul className="pref-people">
              <li>
                <Avatar person={accountPerson(state.account)} size={28} />
                <div>
                  <strong>{state.account.displayName}</strong>
                  <span>{state.account.email}</span>
                </div>
              </li>
            </ul>
          ) : (
            <p className="pref-empty">No account signed in.</p>
          )}
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Mailbox data</strong>
            <span>Sample threads stay on this device. Gmail syncs from your account when you connect Google.</span>
          </div>
          <div className="theme-picker">
            <button
              className={dummy ? "theme-option is-active" : "theme-option"}
              type="button"
              onClick={() => void actions().setDataMode("dummy")}
            >
              Sample mailbox
            </button>
            <button
              className={!dummy ? "theme-option is-active" : "theme-option"}
              type="button"
              onClick={() => void actions().setDataMode("real")}
            >
              Gmail
            </button>
          </div>
        </div>

        <div className="settings-field">
          <div className="settings-field-label">
            <strong>Google</strong>
            <span>
              {state.oauthConfigured
                ? "Sign in with a Desktop OAuth client. Tokens stay in the OS keychain."
                : "Add GOOGLE_CLIENT_ID to desktop/.env. Copy desktop/.env.example to get started."}
            </span>
          </div>
          {google ? (
            <div className="account-card">
              <div className="account-card-icon" aria-hidden>
                <CircleUser size={22} strokeWidth={1.6} />
              </div>
              <div className="account-card-copy">
                <strong>{google.displayName}</strong>
                <span>{google.email}</span>
              </div>
              <button className="ghost-chip" type="button" onClick={() => void actions().disconnectGoogle()}>
                Disconnect
              </button>
            </div>
          ) : (
            <div className="account-card">
              <div className="account-card-copy">
                <strong>No Google account</strong>
                <span>
                  {dummy
                    ? "You’re browsing sample mail. Connect Google, then switch to Gmail to see your inbox."
                    : "Connect Google to load your real mailbox."}
                </span>
              </div>
              {state.signingIn ? (
                <div className="account-card-actions">
                  <span className="account-status">Finish signing in in your browser…</span>
                  <button className="ghost-chip" type="button" onClick={() => actions().cancelGoogle()}>
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  className="btn-primary account-connect"
                  type="button"
                  onClick={() => void actions().connectGoogle()}
                  disabled={state.signingIn}
                >
                  Connect Google
                </button>
              )}
            </div>
          )}
          {google && !dummy ? (
            <div className="account-sync-row">
              <button
                className="ghost-chip"
                type="button"
                onClick={() => void actions().resync()}
                disabled={Boolean(state.syncLabel)}
              >
                {state.syncLabel ? "Syncing…" : "Resync"}
              </button>
              {state.syncLabel ? <span className="account-status">{state.syncLabel}</span> : null}
            </div>
          ) : null}
          {state.authError ? <p className="settings-error">{state.authError}</p> : null}
          {!state.authError && state.electron && !state.oauthConfigured ? (
            <p className="settings-error">
              Add a Desktop OAuth client ID to desktop/.env (GOOGLE_CLIENT_ID). Copy desktop/.env.example, then
              restart npm run dev.
            </p>
          ) : null}
          {!state.electron ? (
            <p className="settings-hint">OAuth and Gmail sync run in the Electron app (`npm run dev`), not the browser tab.</p>
          ) : null}
        </div>
      </div>
    </>
  );
}
