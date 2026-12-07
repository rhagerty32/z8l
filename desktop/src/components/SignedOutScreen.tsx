import { actions, useAppPick } from "../store";

const SIGNED_OUT_KEYS = ["signingIn", "authError"] as const;

/**
 * Hook point for the signed-out screen.
 *
 * Shown by `App` whenever `isSignedOut(state)` is true (desktop app, nobody signed in with Google).
 * This is a minimal placeholder on purpose: Brynn is designing the final signed-out screen and Ryan
 * approves it first. To ship that design, replace the body of this component; nothing else needs to
 * change, because the gating and the Connect Google action already live here.
 *
 * `data-signed-out-screen` marks the root for tests and screenshot tours.
 */
export function SignedOutScreen() {
  const state = useAppPick(SIGNED_OUT_KEYS);
  return (
    <main className="signed-out-screen" data-signed-out-screen="">
      <h1>You’re signed out</h1>
      <p>Connect Google to see your mail.</p>
      <button
        className="primary-chip"
        type="button"
        disabled={state.signingIn}
        onClick={() => void actions().connectGoogle()}
      >
        {state.signingIn ? "Connecting…" : "Connect Google"}
      </button>
      {state.authError ? (
        <p className="signed-out-error" role="alert">
          {state.authError}
        </p>
      ) : null}
    </main>
  );
}
