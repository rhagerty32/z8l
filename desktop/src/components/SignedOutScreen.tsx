import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { actions, useAppPick } from "../store";
import { getTheme, subscribeTheme } from "../theme";
import { ParticleRays } from "./ParticleRays";
import { authErrorCopy } from "../syncError";

const SIGNED_OUT_KEYS = ["signingIn", "authError"] as const;
/** Let the particle-rays click ripple play before the browser takes focus. */
const CONNECT_RIPPLE_MS = 1000;
/** Fade the connect label out before swapping the words. */
const LABEL_FADE_MS = 110;

function subscribeAppearance(listener: () => void) {
  const unsub = subscribeTheme(listener);
  const media = window.matchMedia("(prefers-color-scheme: light)");
  media.addEventListener("change", listener);
  return () => {
    unsub();
    media.removeEventListener("change", listener);
  };
}

function isLightAppearance() {
  const theme = getTheme();
  if (theme === "light") return true;
  if (theme === "dark") return false;
  return window.matchMedia("(prefers-color-scheme: light)").matches;
}

/**
 * The signed-out screen: a centered welcome and one Google control over faded particle rays.
 *
 * Shown by `App` whenever `isSignedOut(state)` is true (desktop app, nobody signed in with Google).
 * Connect morphs into Waiting for Google on the same button, then Cancel appears underneath.
 *
 * `data-signed-out-screen` marks the root for tests and screenshot tours.
 */
export function SignedOutScreen() {
  const state = useAppPick(SIGNED_OUT_KEYS);
  const waiting = state.signingIn;
  const light = useSyncExternalStore(subscribeAppearance, isLightAppearance, () => false);
  const [pending, setPending] = useState(false);
  const timer = useRef<number | null>(null);
  const started = useRef(false);
  const busy = pending || waiting;

  useEffect(() => {
    return () => {
      if (timer.current != null) window.clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    if (waiting) {
      started.current = true;
      setPending(false);
    }
  }, [waiting]);

  const startConnect = () => {
    if (busy) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) {
      started.current = true;
      void actions().connectGoogle();
      return;
    }
    setPending(true);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      started.current = true;
      void actions().connectGoogle();
    }, CONNECT_RIPPLE_MS);
  };

  const cancelConnect = () => {
    if (timer.current != null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    setPending(false);
    if (started.current || waiting) {
      started.current = false;
      actions().cancelGoogle();
    }
  };

  return (
    <main className="signed-out-screen" data-signed-out-screen={waiting ? "waiting" : "home"}>
      <div className="signed-out-rays" aria-hidden>
        <ParticleRays
          color="#3D7A59"
          particleColor={light ? "#3D7A59" : "#8DBE9F"}
          intensity={light ? 0.56 : 0.62}
          length={1.18}
          particleCount={11000}
          sparkle={0.55}
          rippleStrength={0.4}
          lightMode={light}
        />
      </div>
      <div className="signed-out-content">
        <h1 className="signed-out-title">Welcome to z8l</h1>
        <div className="signed-out-actions">
          <GoogleConnectButton busy={busy} onClick={startConnect} />
          <div className="signed-out-cancel-slot">
            <button
              className={`signed-out-cancel${busy ? " is-visible" : ""}`}
              type="button"
              onClick={cancelConnect}
              tabIndex={busy ? 0 : -1}
              aria-hidden={!busy}
            >
              Cancel
            </button>
          </div>
        </div>
        {state.authError && !busy ? (
          <p className="signed-out-error" role="alert">
            <strong>{authErrorCopy(state.authError).title}.</strong> {authErrorCopy(state.authError).detail}
          </p>
        ) : null}
      </div>
    </main>
  );
}

function GoogleConnectButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const idleRef = useRef<HTMLSpanElement>(null);
  const waitRef = useRef<HTMLSpanElement>(null);
  const [labelWidth, setLabelWidth] = useState<number>();
  const [shownBusy, setShownBusy] = useState(busy);
  const [hiding, setHiding] = useState(false);
  const labelOn = !hiding;
  const wide = busy || shownBusy;

  useLayoutEffect(() => {
    const idle = idleRef.current?.offsetWidth ?? 0;
    const wait = waitRef.current?.offsetWidth ?? 0;
    const next = wide ? wait : idle;
    if (next) setLabelWidth(next);
  }, [wide]);

  useEffect(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) {
      setShownBusy(busy);
      setHiding(false);
      return;
    }

    if (!hiding) {
      if (busy !== shownBusy) setHiding(true);
      return;
    }

    const id = window.setTimeout(() => {
      setShownBusy(busy);
      setHiding(false);
    }, LABEL_FADE_MS);
    return () => window.clearTimeout(id);
  }, [busy, shownBusy, hiding]);

  return (
    <button
      className={`google-connect-button${busy ? " is-busy" : ""}`}
      type="button"
      onClick={onClick}
      aria-disabled={busy}
      aria-busy={busy}
      aria-label={busy ? "Waiting for Google" : "Connect Google"}
    >
      <span className="google-connect-mark" aria-hidden>
        <svg className="google-connect-g" width="18" height="18" viewBox="0 0 24 24">
          <path
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            fill="#4285F4"
          />
          <path
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            fill="#34A853"
          />
          <path
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            fill="#FBBC04"
          />
          <path
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            fill="#EA4335"
          />
        </svg>
        <span className="google-connect-spinner">
          <span />
        </span>
      </span>
      <span
        className={`google-connect-label${labelOn ? "" : " is-fading"}`}
        aria-hidden
        style={labelWidth != null ? { width: labelWidth } : undefined}
      >
        <span className="is-measure" ref={idleRef}>
          Connect Google
        </span>
        <span className="is-measure" ref={waitRef}>
          Waiting for Google
        </span>
        <span className="is-shown">{shownBusy ? "Waiting for Google" : "Connect Google"}</span>
      </span>
    </button>
  );
}
