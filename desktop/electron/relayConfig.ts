/**
 * The three PUBLIC values the app needs for the default Gmail push relay. None is a secret: the Supabase
 * URL and anon key are meant to ship in clients, and the function URL is derived from the Supabase URL.
 * The service key, the JWT secret, the HMAC secret and everything Google-side live in Supabase function
 * secrets only and never reach the app.
 */
export type RelayConfig = {
  /** https://<ref>.supabase.co/functions/v1 */
  functionsUrl: string;
  /** wss://<ref>.supabase.co/realtime/v1/websocket */
  realtimeUrl: string;
  /** https://<ref>.supabase.co/rest/v1 — PostgREST. Crash reports insert here with the anon key. */
  restUrl: string;
  /** The public anon key (only used as the Realtime `apikey`; it can read nothing without a relay JWT). */
  anonKey: string;
};

/** Null (relay off, app polls) unless both values are present and the URL is a plain https origin. */
export function parseRelayConfig(supabaseUrl: string | null | undefined, anonKey: string | null | undefined): RelayConfig | null {
  const key = anonKey?.trim();
  const raw = supabaseUrl?.trim();
  if (!key || !raw || /\s/.test(key)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  return {
    functionsUrl: `${url.origin}/functions/v1`,
    realtimeUrl: `wss://${url.host}/realtime/v1/websocket`,
    restUrl: `${url.origin}/rest/v1`,
    anonKey: key,
  };
}
