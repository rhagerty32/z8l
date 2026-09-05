import { CircleUser } from "lucide-react";
import { actions, type AppState } from "../store";

export function SettingsAccounts({ state }: { state: AppState }) {
  const dummy = state.dataMode === "dummy";
  const google = state.google;
  const preview = state.uiPreview;

  return (
    <>
      <header className="settings-header">
        <div>
          <h2>Accounts</h2>
          <p>
            {preview
              ? "UI preview mode — sample mail only. Google sign-in and Gmail sync are disabled."
              : "One Google account for now. Dummy mail is local sample data."}
          </p>
        </div>
      </header>
      <div className="settings-body settings-accounts-body">
        {preview ? (
          <div className="settings-field">
            <div className="account-card">
              <div className="account-card-icon" aria-hidden>
                <CircleUser size={22} strokeWidth={1.6} />
              </div>
              <div className="account-card-copy">
                <strong>UI preview</strong>
                <span>
                  Seeded threads for inbox, thread, compose, settings, and empty states. Nothing leaves this
                  machine.
                </span>
              </div>
            </div>
          </div>
        ) : (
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
              <div className="account-card-icon" aria-hidden>
                <CircleUser size={22} strokeWidth={1.6} />
              </div>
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
                className="ghost-chip account-resync"
                type="button"
                onClick={() => void actions().resync()}
              >
                {state.syncLabel ? "Syncing…" : "Resync"}
              </button>
              {state.syncLabel ? <span className="account-status">{state.syncLabel}</span> : null}
            </div>
          ) : null}
          {state.authError ? (
            <p className="status-callout is-danger" role="alert">
              {state.authError}
            </p>
          ) : null}
          {!state.authError && state.electron && !state.oauthConfigured ? (
            <p className="status-callout is-danger" role="alert">
              Add a Desktop OAuth client ID to desktop/.env (GOOGLE_CLIENT_ID). Copy desktop/.env.example, then
              restart npm run dev.
            </p>
          ) : null}
          {!state.electron ? (
            <p className="status-callout">
              OAuth and Gmail sync run in the Electron app (`npm run dev`), not the browser tab.
            </p>
          ) : null}
        </div>
        )}
      </div>
    </>
  );
}
