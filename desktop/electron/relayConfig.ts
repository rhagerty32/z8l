/**
 * The one PUBLIC value the app needs for the default Gmail push relay: the relay's own https address
 * (a Vercel project). It is not a secret. The HMAC secret, the token secret, the Redis credentials and
 * everything Google-side live in Vercel environment variables only and never reach the app.
 */
export type RelayConfig = {
  /** https://z8l-push-relay.vercel.app (an origin, no path). The app calls /api/gmail-register and /api/gmail-listen. */
  baseUrl: string;
};

/** Null (relay off, app polls) unless the value is a plain https origin. */
export function parseRelayConfig(relayUrl: string | null | undefined): RelayConfig | null {
  const raw = relayUrl?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  return { baseUrl: url.origin };
}
