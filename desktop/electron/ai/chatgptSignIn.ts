import { AiProviderError, type AiSetupEvent } from "./types.js";
import {
  SIWC,
  buildAuthorizeUrl,
  createPkce,
  discoverSiwc,
  earliestRefreshAt,
  exchangeAuthorizationCode,
  hasPlanUsage,
  parseCallback,
  parseScopes,
  refreshAccessToken,
  revokeRefreshToken,
  type SiwcDiscovery,
} from "./chatgptOAuth.js";
import { fetchJwks, verifyIdToken } from "./chatgptJwt.js";
import { startLoopback, type LoopbackListener } from "./chatgptLoopback.js";
import type { AiFetch } from "./http.js";

export type ChatGptRecord = {
  email: string;
  issuer: string;
  subject: string;
  clientId: string;
  hostId: string;
  idToken: string;
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresAt: number;
  earliestRefreshAt: number | null;
  scopes: string[];
  savedAt: string;
  sharing: boolean;
};

export type ChatGptSignInStore = {
  hostId(): string;
  load(): ChatGptRecord | null;
  save(record: ChatGptRecord): void;
};

export type ChatGptSignInInput = {
  fetchImpl: AiFetch;
  openUrl: (url: string) => Promise<void> | void;
  store: ChatGptSignInStore;
  emit?: (event: AiSetupEvent) => void;
  signal?: AbortSignal;
  now?: () => number;
  forceConsent?: boolean;
  newAccount?: boolean;
  startListener?: () => Promise<LoopbackListener>;
};

let activeAbort: AbortController | null = null;

export function cancelChatGptSignIn(): void {
  activeAbort?.abort();
  activeAbort = null;
}

export async function signInWithChatGpt(input: ChatGptSignInInput): Promise<ChatGptRecord> {
  const now = input.now ?? Date.now;
  const emit = input.emit ?? (() => undefined);
  const localAbort = new AbortController();
  activeAbort = localAbort;
  const onOuter = () => localAbort.abort();
  input.signal?.addEventListener("abort", onOuter, { once: true });
  const listener = await (input.startListener ?? startLoopback)();
  try {
    emit({ phase: "signin", status: "running", message: "Opening ChatGPT…" });
    const endpoints = await discoverSiwc(input.fetchImpl);
    const saved = input.newAccount ? null : input.store.load();
    const pkce = createPkce();
    const hostId = saved?.hostId || input.store.hostId();
    const url = buildAuthorizeUrl({
      endpoints,
      redirectUri: listener.redirectUri,
      pkce,
      hostId,
      clientId: saved?.clientId,
      email: saved?.email,
      idTokenHint: saved?.idToken,
      forceConsent: input.forceConsent || (saved != null && !saved.sharing),
    });
    emit({ phase: "signin", status: "url", message: "Finish in the browser. We’ll continue when you’re signed in.", url });
    const pendingPromise = listener.wait(localAbort.signal);
    await input.openUrl(url);
    emit({ phase: "signin", status: "waiting", message: "Finish in the browser. We’ll continue when you’re signed in.", url });
    const pending = await pendingPromise;
    try {
      const parsed = parseCallback(pending.url, pkce.state, saved?.clientId);
      input.store.save({
        email: saved?.email ?? "",
        issuer: endpoints.issuer,
        subject: saved?.subject ?? "",
        clientId: parsed.clientId,
        hostId,
        idToken: saved?.idToken ?? "",
        accessToken: saved?.accessToken ?? "",
        refreshToken: saved?.refreshToken ?? "",
        tokenType: saved?.tokenType ?? "Bearer",
        expiresAt: saved?.expiresAt ?? 0,
        earliestRefreshAt: saved?.earliestRefreshAt ?? null,
        scopes: saved?.scopes ?? [],
        savedAt: saved?.savedAt ?? new Date(now()).toISOString(),
        sharing: saved?.sharing ?? false,
      });
      const tokens = await exchangeAuthorizationCode({
        fetchImpl: input.fetchImpl,
        tokenEndpoint: endpoints.token_endpoint,
        clientId: parsed.clientId,
        code: parsed.code,
        verifier: pkce.verifier,
        redirectUri: listener.redirectUri,
      });
      if (!tokens.id_token) {
        throw new AiProviderError(
          "unknown",
          "ChatGPT did not return a verifiable identity.",
          "Please try signing in again.",
        );
      }
      if (tokens.token_type && tokens.token_type.toLowerCase() !== "bearer") {
        throw new AiProviderError("unknown", "ChatGPT returned an unsupported connection.", "Sign in again.");
      }
      const jwks = await fetchJwks(endpoints.jwks_uri, input.fetchImpl);
      const identity = await verifyIdToken({
        token: tokens.id_token,
        audience: parsed.clientId,
        nonce: pkce.nonce,
        issuer: endpoints.issuer,
        jwks,
        now: now(),
      });
      if (saved?.subject && identity.sub !== saved.subject && saved.clientId === parsed.clientId) {
        throw new AiProviderError(
          "unknown",
          "This sign-in returned a different ChatGPT account.",
          "Use a different account, or keep the saved connection.",
        );
      }
      const scopes = parseScopes(tokens.scope);
      const sharing = hasPlanUsage(scopes);
      const record: ChatGptRecord = {
        email: identity.email,
        issuer: endpoints.issuer,
        subject: identity.sub,
        clientId: parsed.clientId,
        hostId,
        idToken: tokens.id_token,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? "",
        tokenType: tokens.token_type || "Bearer",
        expiresAt: now() + tokens.expires_in * 1000,
        earliestRefreshAt: earliestRefreshAt(tokens.earliest_refresh_at, now()),
        scopes,
        savedAt: new Date(now()).toISOString(),
        sharing,
      };
      input.store.save(record);
      pending.finish(true, sharing ? "You’re signed in. You can return to z8l." : "Signed in, but plan use isn’t enabled. You can return to z8l.");
      if (!sharing) {
        throw new AiProviderError(
          "plan_declined",
          "ChatGPT plan use isn’t enabled.",
          "Sign in again and allow “Use your ChatGPT plan”, or use Codex or an API key.",
        );
      }
      emit({ phase: "signin", status: "ok", message: "Signed in." });
      return record;
    } catch (error) {
      const mapped = error instanceof AiProviderError ? error : new AiProviderError("unknown", "ChatGPT sign-in could not be completed.", "Start again.");
      pending.finish(false, mapped.message);
      throw mapped;
    }
  } finally {
    input.signal?.removeEventListener("abort", onOuter);
    if (activeAbort === localAbort) activeAbort = null;
    await listener.close();
  }
}

const RENEWAL_MARGIN_MS = 3 * 60_000;
let refreshChain: Promise<unknown> = Promise.resolve();

export async function accessTokenForRecord(input: {
  record: ChatGptRecord;
  fetchImpl: AiFetch;
  store: ChatGptSignInStore;
  now?: () => number;
  endpoints?: SiwcDiscovery;
}): Promise<ChatGptRecord> {
  const run = async () => {
    const now = input.now ?? Date.now;
    let record = input.record;
    if (!record.sharing || !hasPlanUsage(record.scopes)) {
      throw new AiProviderError(
        "plan_declined",
        "ChatGPT plan use isn’t enabled.",
        "Sign in again and allow “Use your ChatGPT plan”, or use Codex or an API key.",
      );
    }
    if (record.expiresAt - now() > RENEWAL_MARGIN_MS) return record;
    if (record.earliestRefreshAt && record.earliestRefreshAt > now() && record.expiresAt > now()) return record;
    if (!record.refreshToken) {
      if (record.expiresAt > now()) return record;
      throw new AiProviderError("session_expired", "Your ChatGPT connection expired.", "Sign in with ChatGPT again.");
    }
    const endpoints = input.endpoints ?? (await discoverSiwc(input.fetchImpl));
    const tokens = await refreshAccessToken({
      fetchImpl: input.fetchImpl,
      tokenEndpoint: endpoints.token_endpoint,
      clientId: record.clientId,
      refreshToken: record.refreshToken,
    });
    if (!tokens.refresh_token) {
      throw new AiProviderError("session_expired", "Your ChatGPT connection expired.", "Sign in with ChatGPT again.");
    }
    const scopes = parseScopes(tokens.scope) ;
    record = {
      ...record,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      idToken: tokens.id_token || record.idToken,
      expiresAt: now() + tokens.expires_in * 1000,
      earliestRefreshAt: earliestRefreshAt(tokens.earliest_refresh_at, now()),
      scopes: scopes.length ? scopes : record.scopes,
      sharing: hasPlanUsage(scopes.length ? scopes : record.scopes),
      savedAt: new Date(now()).toISOString(),
    };
    input.store.save(record);
    if (!record.sharing) {
      throw new AiProviderError(
        "plan_declined",
        "ChatGPT plan use isn’t enabled.",
        "Sign in again and allow “Use your ChatGPT plan”, or use Codex or an API key.",
      );
    }
    return record;
  };
  const next = refreshChain.then(run, run);
  refreshChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export async function logoutChatGpt(input: {
  fetchImpl: AiFetch;
  store: ChatGptSignInStore;
}): Promise<{ confirmed: boolean }> {
  const record = input.store.load();
  let confirmed = !record?.refreshToken;
  if (record?.refreshToken) {
    const endpoints = await discoverSiwc(input.fetchImpl);
    if (endpoints.revocation_endpoint) {
      confirmed = await revokeRefreshToken({
        fetchImpl: input.fetchImpl,
        revocationEndpoint: endpoints.revocation_endpoint,
        clientId: record.clientId,
        refreshToken: record.refreshToken,
      });
    }
  }
  if (record) {
    input.store.save({
      ...record,
      accessToken: "",
      refreshToken: "",
      idToken: record.idToken,
      sharing: false,
      expiresAt: 0,
    });
  }
  return { confirmed };
}

export { SIWC };
